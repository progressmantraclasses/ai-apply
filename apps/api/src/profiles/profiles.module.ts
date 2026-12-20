import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { formatDateParts, parseFlexibleDate } from '@applypilot/ats-adapters';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { createProfileSchema, updateProfileSchema } from '@applypilot/validation';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.module';

export interface ProfileUpsertPayload {
  fullName?: string;
  email?: string | null;
  phone?: string | null;
  location?: string | null;
  linkedinUrl?: string | null;
  githubUrl?: string | null;
  portfolioUrl?: string | null;
  currentDesignation?: string | null;
  experienceYears?: number | null;
  expectedSalary?: string | null;
  noticePeriod?: string | null;
  preferences?: Record<string, unknown> | null;
  isDefault?: boolean;
  educations?: Array<{
    institution: string;
    degree: string;
    fieldOfStudy?: string | null;
    startDate?: string | null;
    endDate?: string | null;
    grade?: string | null;
  }>;
  experiences?: Array<{
    company: string;
    designation: string;
    employmentType?: string | null;
    startDate?: string | null;
    endDate?: string | null;
    isCurrent?: boolean;
    description?: string | null;
  }>;
  skills?: Array<{
    name: string;
    proficiency?: string | null;
    yearsOfExperience?: number | null;
  }>;
  projects?: Array<{
    title: string;
    description?: string | null;
    technologies?: string[];
    projectUrl?: string | null;
  }>;
  certifications?: Array<{
    name: string;
    issuer?: string | null;
    issueDate?: string | null;
    expiryDate?: string | null;
    credentialUrl?: string | null;
  }>;
  achievements?: Array<{
    title: string;
    description?: string | null;
    date?: string | null;
  }>;
}

const PROFILE_INCLUDE = {
  educations: true,
  experiences: true,
  profileSkills: { include: { skill: true } },
  projects: true,
  certifications: true,
  achievements: true,
} as const;

/** Stores dates in one shape ("Jun 2023" / "2023" / "Present") so autofill can always read the month and year. */
function normalizeOne(value?: string | null): string | null | undefined {
  if (value === undefined || value === null) return value;
  const parsed = parseFlexibleDate(value);
  return formatDateParts(parsed) ?? (parsed?.present ? "Present" : value.trim() || null);
}
function normalizeDates<T extends { startDate?: string | null; endDate?: string | null }>(rows: T[]): T[] {
  return rows.map((r) => ({ ...r, startDate: normalizeOne(r.startDate), endDate: normalizeOne(r.endDate) }));
}
function normalizeExperienceDates<T extends { startDate?: string | null; endDate?: string | null; isCurrent?: boolean }>(rows: T[]): T[] {
  return normalizeDates(rows).map((r) => ({ ...r, isCurrent: r.isCurrent ?? r.endDate === "Present" }));
}

@Injectable()
export class ProfilesService {
  constructor(private readonly prisma: PrismaService) {}

  private serialize(profile: Prisma.CandidateProfileGetPayload<{ include: typeof PROFILE_INCLUDE }>) {
    const { profileSkills, ...rest } = profile;
    return {
      ...rest,
      skills: profileSkills.map((ps) => ({
        name: ps.skill.name,
        proficiency: ps.proficiency,
        yearsOfExperience: ps.yearsOfExperience,
      })),
    };
  }

  async list(userId: string) {
    const profiles = await this.prisma.candidateProfile.findMany({
      where: { userId },
      include: PROFILE_INCLUDE,
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
    return profiles.map((p) => this.serialize(p));
  }

  async getById(userId: string, id: string) {
    const profile = await this.prisma.candidateProfile.findFirst({
      where: { id, userId },
      include: PROFILE_INCLUDE,
    });
    if (!profile) throw new NotFoundException('Candidate profile not found');
    return this.serialize(profile);
  }

  /**
   * Resolves skill catalog rows OUTSIDE the interactive transaction in 2 bulk queries
   * instead of N sequential `tx.skill.upsert` round-trips (which exceeded Prisma's 5s
   * transaction timeout over remote serverless <-> Supabase PgBouncer links).
   */
  private async resolveSkillLinks(
    skills: NonNullable<ProfileUpsertPayload['skills']>,
  ): Promise<Array<{ skillId: string; proficiency: string | null; yearsOfExperience: number | null }>> {
    const byName = new Map<string, { name: string; proficiency: string | null; yearsOfExperience: number | null }>();
    for (const s of skills) {
      const cleanName = s.name.trim();
      if (!cleanName) continue;
      const prev = byName.get(cleanName);
      byName.set(cleanName, {
        name: cleanName,
        proficiency: s.proficiency ?? prev?.proficiency ?? null,
        yearsOfExperience: s.yearsOfExperience ?? prev?.yearsOfExperience ?? null,
      });
    }
    const uniqueNames = Array.from(byName.keys());
    if (uniqueNames.length === 0) return [];

    await this.prisma.skill.createMany({
      data: uniqueNames.map((name) => ({ name })),
      skipDuplicates: true,
    });
    const rows = await this.prisma.skill.findMany({
      where: { name: { in: uniqueNames } },
      select: { id: true, name: true },
    });
    const idByName = new Map(rows.map((r) => [r.name, r.id]));

    const links: Array<{ skillId: string; proficiency: string | null; yearsOfExperience: number | null }> = [];
    for (const [name, entry] of byName.entries()) {
      const skillId = idByName.get(name);
      if (!skillId) continue;
      links.push({
        skillId,
        proficiency: entry.proficiency,
        yearsOfExperience: entry.yearsOfExperience,
      });
    }
    return links;
  }

  async create(userId: string, dto: ProfileUpsertPayload) {
    if (!dto.fullName) throw new BadRequestException('fullName is required');

    const skillLinks = dto.skills?.length ? await this.resolveSkillLinks(dto.skills) : [];

    const createdId = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.candidateProfile.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }

      const existingCount = await tx.candidateProfile.count({ where: { userId } });

      const profile = await tx.candidateProfile.create({
        data: {
          userId,
          fullName: dto.fullName!,
          email: dto.email || null,
          phone: dto.phone || null,
          location: dto.location || null,
          linkedinUrl: dto.linkedinUrl || null,
          githubUrl: dto.githubUrl || null,
          portfolioUrl: dto.portfolioUrl || null,
          currentDesignation: dto.currentDesignation || null,
          experienceYears: dto.experienceYears ?? null,
          expectedSalary: dto.expectedSalary || null,
          noticePeriod: dto.noticePeriod || null,
          preferences: (dto.preferences ?? {}) as Prisma.InputJsonValue,
          isDefault: dto.isDefault ?? existingCount === 0,
          educations: dto.educations?.length ? { create: normalizeDates(dto.educations) } : undefined,
          experiences: dto.experiences?.length ? { create: normalizeExperienceDates(dto.experiences) } : undefined,
          projects: dto.projects?.length
            ? {
                create: dto.projects.map((p) => ({
                  ...p,
                  technologies: (p.technologies ?? []) as Prisma.InputJsonValue,
                })),
              }
            : undefined,
          certifications: dto.certifications?.length ? { create: dto.certifications } : undefined,
          achievements: dto.achievements?.length ? { create: dto.achievements } : undefined,
          profileSkills: skillLinks.length
            ? { createMany: { data: skillLinks, skipDuplicates: true } }
            : undefined,
        },
      });

      return profile.id;
    }, { maxWait: 10_000, timeout: 20_000 });

    return this.getById(userId, createdId);
  }

  async update(userId: string, id: string, dto: ProfileUpsertPayload) {
    const existing = await this.prisma.candidateProfile.findFirst({ where: { id, userId } });
    if (!existing) throw new NotFoundException('Candidate profile not found');

    const skillLinks = dto.skills !== undefined ? await this.resolveSkillLinks(dto.skills) : undefined;

    await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.candidateProfile.updateMany({
          where: { userId, isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }

      await tx.candidateProfile.update({
        where: { id },
        data: {
          ...(dto.fullName !== undefined ? { fullName: dto.fullName } : {}),
          ...(dto.email !== undefined ? { email: dto.email || null } : {}),
          ...(dto.phone !== undefined ? { phone: dto.phone || null } : {}),
          ...(dto.location !== undefined ? { location: dto.location || null } : {}),
          ...(dto.linkedinUrl !== undefined ? { linkedinUrl: dto.linkedinUrl || null } : {}),
          ...(dto.githubUrl !== undefined ? { githubUrl: dto.githubUrl || null } : {}),
          ...(dto.portfolioUrl !== undefined ? { portfolioUrl: dto.portfolioUrl || null } : {}),
          ...(dto.currentDesignation !== undefined ? { currentDesignation: dto.currentDesignation || null } : {}),
          ...(dto.experienceYears !== undefined ? { experienceYears: dto.experienceYears } : {}),
          ...(dto.expectedSalary !== undefined ? { expectedSalary: dto.expectedSalary || null } : {}),
          ...(dto.noticePeriod !== undefined ? { noticePeriod: dto.noticePeriod || null } : {}),
          ...(dto.preferences !== undefined
            ? { preferences: (dto.preferences ?? {}) as Prisma.InputJsonValue }
            : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
        },
      });

      if (dto.educations !== undefined) {
        await tx.education.deleteMany({ where: { profileId: id } });
        if (dto.educations.length) {
          await tx.education.createMany({
            data: normalizeDates(dto.educations).map((e) => ({ ...e, profileId: id })),
          });
        }
      }

      if (dto.experiences !== undefined) {
        await tx.experience.deleteMany({ where: { profileId: id } });
        if (dto.experiences.length) {
          await tx.experience.createMany({
            data: normalizeExperienceDates(dto.experiences).map((e) => ({ ...e, profileId: id })),
          });
        }
      }

      if (dto.projects !== undefined) {
        await tx.project.deleteMany({ where: { profileId: id } });
        if (dto.projects.length) {
          await tx.project.createMany({
            data: dto.projects.map((p) => ({
              ...p,
              profileId: id,
              technologies: (p.technologies ?? []) as Prisma.InputJsonValue,
            })),
          });
        }
      }

      if (dto.certifications !== undefined) {
        await tx.certification.deleteMany({ where: { profileId: id } });
        if (dto.certifications.length) {
          await tx.certification.createMany({
            data: dto.certifications.map((c) => ({ ...c, profileId: id })),
          });
        }
      }

      if (dto.achievements !== undefined) {
        await tx.achievement.deleteMany({ where: { profileId: id } });
        if (dto.achievements.length) {
          await tx.achievement.createMany({
            data: dto.achievements.map((a) => ({ ...a, profileId: id })),
          });
        }
      }

      if (skillLinks !== undefined) {
        await tx.profileSkill.deleteMany({ where: { profileId: id } });
        if (skillLinks.length) {
          await tx.profileSkill.createMany({
            data: skillLinks.map((s) => ({ ...s, profileId: id })),
            skipDuplicates: true,
          });
        }
      }
    }, { maxWait: 10_000, timeout: 20_000 });

    return this.getById(userId, id);
  }

  async remove(userId: string, id: string) {
    const existing = await this.prisma.candidateProfile.findFirst({ where: { id, userId } });
    if (!existing) throw new NotFoundException('Candidate profile not found');
    await this.prisma.candidateProfile.delete({ where: { id } });
    return { deleted: true };
  }
}

@ApiTags('Profiles')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('profiles')
export class ProfilesController {
  constructor(private readonly profilesService: ProfilesService) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.profilesService.list(user.userId);
  }

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createProfileSchema)) body: ProfileUpsertPayload,
  ) {
    return this.profilesService.create(user.userId, body);
  }

  @Get(':id')
  getOne(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.profilesService.getById(user.userId, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateProfileSchema)) body: ProfileUpsertPayload,
  ) {
    return this.profilesService.update(user.userId, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.profilesService.remove(user.userId, id);
  }
}

@Module({
  controllers: [ProfilesController],
  providers: [ProfilesService],
  exports: [ProfilesService],
})
export class ProfilesModule {}
