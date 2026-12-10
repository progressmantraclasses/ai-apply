import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  ParseUUIDPipe,
} from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import * as path from 'path';
import { ALLOWED_RESUME_EXTENSIONS, ALLOWED_RESUME_MIME_TYPES } from '@applypilot/config';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { PrismaService } from '../prisma/prisma.module';
import { QueueService } from '../queue/queue.module';
import { LocalStorageService } from '../storage/storage.module';
import { AIModule, AIService } from '../ai/ai.module';
import { ResumeParserService, mergeAiResume } from './resume-parser.service';

@Injectable()
export class ResumesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: LocalStorageService,
    private readonly parser: ResumeParserService,
    private readonly queueService: QueueService,
    private readonly ai: AIService,
  ) {}

  private readonly logger = new Logger(ResumesService.name);

  async list(userId: string) {
    return this.prisma.resume.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async getById(userId: string, id: string) {
    const resume = await this.prisma.resume.findFirst({ where: { id, userId } });
    if (!resume) throw new NotFoundException('Resume not found');
    return resume;
  }

  async upload(
    userId: string,
    file: Express.Multer.File,
    options: { profileId?: string; isDefault?: boolean },
  ) {
    if (!file) throw new BadRequestException('Resume file is required');

    const ext = path.extname(file.originalname).toLowerCase();
    const allowedExt = (ALLOWED_RESUME_EXTENSIONS as readonly string[]).includes(ext);

    if (!allowedExt) {
      throw new BadRequestException('Only PDF and DOCX resume files are supported');
    }
    // The name and MIME type come from the client and can lie: check the file's real signature too.
    const head = file.buffer?.subarray(0, 5).toString('latin1') ?? '';
    const isPdf = head.startsWith('%PDF-');
    const isZip = head.startsWith('PK\u0003\u0004'); // .docx is a zip container
    if ((ext === '.pdf' && !isPdf) || (ext === '.docx' && !isZip)) {
      throw new BadRequestException('The file content does not match its type. Upload a real PDF or DOCX.');
    }

    const maxBytes = Number(process.env.MAX_RESUME_SIZE_MB || 10) * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new BadRequestException(`Resume exceeds maximum size of ${process.env.MAX_RESUME_SIZE_MB || 10}MB`);
    }

    if (options.profileId) {
      const profile = await this.prisma.candidateProfile.findFirst({
        where: { id: options.profileId, userId },
      });
      if (!profile) throw new BadRequestException('Invalid profileId');
    }

    const stored = await this.storage.save(file.buffer, file.originalname, `resumes/${userId}`);
    const fileType = ext === '.docx' ? 'docx' : 'pdf';

    const existingCount = await this.prisma.resume.count({ where: { userId } });
    const shouldBeDefault = options.isDefault ?? existingCount === 0;

    const resume = await this.prisma.$transaction(async (tx) => {
      if (shouldBeDefault) {
        await tx.resume.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.resume.create({
        data: {
          userId,
          profileId: options.profileId || null,
          fileName: file.originalname,
          storagePath: stored.storagePath,
          fileType,
          fileSize: stored.size,
          parseStatus: 'PENDING',
          isDefault: shouldBeDefault,
        },
      });
    });

    await this.queueService.enqueueResumeParse(resume.id, userId);
    return this.parseResume(userId, resume.id);
  }

  async parseResume(userId: string, id: string) {
    const resume = await this.getById(userId, id);
    await this.prisma.resume.update({
      where: { id: resume.id },
      data: { parseStatus: 'PROCESSING' },
    });

    try {
      const buffer = await this.storage.read(resume.storagePath);
      const parsedText = await this.parser.extractText(buffer, resume.fileType);
      const rules = this.parser.parseStructuredText(parsedText);
      // The LLM reads company / role / dates / descriptions far better than rules; its answer is verified against
      // the resume text and merged. Any failure (no key, rate limit, bad JSON) keeps the rule-based result.
      let parsedData = mergeAiResume(rules, null, parsedText);
      try {
        const aiResult = await this.ai.parseResume(userId, parsedText);
        parsedData = mergeAiResume(rules, aiResult, parsedText);
      } catch (err) {
        this.logger.warn(`AI resume parsing failed, using rule-based parse: ${err instanceof Error ? err.message : String(err)}`);
      }

      return await this.prisma.resume.update({
        where: { id: resume.id },
        data: {
          parsedText,
          parsedData: parsedData as unknown as Prisma.InputJsonValue,
          parseStatus: 'COMPLETED',
        },
      });
    } catch (err) {
      await this.prisma.resume.update({
        where: { id: resume.id },
        data: { parseStatus: 'FAILED' },
      });
      throw err;
    }
  }

  async updateMeta(
    userId: string,
    id: string,
    dto: { isDefault?: boolean; profileId?: string | null; fileName?: string },
  ) {
    await this.getById(userId, id);

    if (dto.profileId) {
      const profile = await this.prisma.candidateProfile.findFirst({
        where: { id: dto.profileId, userId },
      });
      if (!profile) throw new BadRequestException('Invalid profileId');
    }

    const cleanFileName = dto.fileName?.trim();

    return this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.resume.updateMany({
          where: { userId, isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }
      return tx.resume.update({
        where: { id },
        data: {
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
          ...(dto.profileId !== undefined ? { profileId: dto.profileId } : {}),
          ...(cleanFileName ? { fileName: cleanFileName } : {}),
        },
      });
    });
  }

  async getFileBuffer(userId: string, id: string) {
    const resume = await this.getById(userId, id);
    const buffer = await this.storage.read(resume.storagePath);
    return { resume, buffer };
  }

  async remove(userId: string, id: string) {
    const resume = await this.getById(userId, id);
    await this.prisma.resume.delete({ where: { id: resume.id } });
    await this.storage.delete(resume.storagePath);
    return { deleted: true };
  }
}

@ApiTags('Resumes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('resumes')
export class ResumesController {
  constructor(private readonly resumesService: ResumesService) {}

  @Post('upload')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 15 * 1024 * 1024 },
    }),
  )
  upload(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { profileId?: string; isDefault?: string },
  ) {
    return this.resumesService.upload(user.userId, file, {
      profileId: body?.profileId || undefined,
      isDefault: body?.isDefault === 'true',
    });
  }

  @Get()
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.resumesService.list(user.userId);
  }

  @Get(':id')
  getOne(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.resumesService.getById(user.userId, id);
  }

  @Get(':id/file')
  async downloadFile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const { resume, buffer } = await this.resumesService.getFileBuffer(user.userId, id);
    const mime =
      resume.fileType === 'docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/pdf';
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', `inline; filename="${resume.fileName.replace(/"/g, '')}"`);
    res.send(buffer);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { isDefault?: boolean; profileId?: string | null; fileName?: string },
  ) {
    return this.resumesService.updateMeta(user.userId, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.resumesService.remove(user.userId, id);
  }

  @Post(':id/parse')
  parse(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.resumesService.parseResume(user.userId, id);
  }
}

@Module({
  imports: [AIModule],
  controllers: [ResumesController],
  providers: [ResumesService, ResumeParserService],
  exports: [ResumesService, ResumeParserService],
})
export class ResumesModule {}
