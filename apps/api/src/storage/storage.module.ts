import { Global, Injectable, Module } from '@nestjs/common';
import { promises as fs } from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';

export interface StoredFile {
  storagePath: string;
  size: number;
}

export interface StorageProvider {
  save(buffer: Buffer, originalName: string, folder?: string): Promise<StoredFile>;
  read(storagePath: string): Promise<Buffer>;
  delete(storagePath: string): Promise<void>;
}

@Injectable()
export class LocalStorageService implements StorageProvider {
  private readonly baseDir: string;

  constructor() {
    this.baseDir = path.resolve(process.env.UPLOAD_DIR || './uploads');
  }

  async save(buffer: Buffer, originalName: string, folder = 'resumes'): Promise<StoredFile> {
    const safeExt = path.extname(originalName).replace(/[^a-zA-Z0-9.]/g, '').toLowerCase();
    const fileName = `${randomUUID()}${safeExt}`;
    const dirPath = path.join(this.baseDir, folder);
    await fs.mkdir(dirPath, { recursive: true });
    const fullPath = path.join(dirPath, fileName);
    await fs.writeFile(fullPath, buffer);
    return {
      storagePath: path.relative(this.baseDir, fullPath).replace(/\\/g, '/'),
      size: buffer.length,
    };
  }

  async read(storagePath: string): Promise<Buffer> {
    const fullPath = path.resolve(this.baseDir, storagePath);
    if (!fullPath.startsWith(this.baseDir)) {
      throw new Error('Invalid storage path');
    }
    return fs.readFile(fullPath);
  }

  async delete(storagePath: string): Promise<void> {
    const fullPath = path.resolve(this.baseDir, storagePath);
    if (!fullPath.startsWith(this.baseDir)) {
      throw new Error('Invalid storage path');
    }
    await fs.unlink(fullPath).catch(() => undefined);
  }
}

@Global()
@Module({
  providers: [LocalStorageService],
  exports: [LocalStorageService],
})
export class StorageModule {}
