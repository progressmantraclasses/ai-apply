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

/**
 * Storage facade. STORAGE_DRIVER=local (default, single node) or s3 (S3 / R2 / MinIO — REQUIRED for
 * more than one API/worker replica, because replicas can't share a local disk).
 * Needs `npm i @aws-sdk/client-s3 -w @applypilot/api` and S3_BUCKET (+ S3_REGION, S3_ENDPOINT, creds).
 * Keeps the LocalStorageService name so existing injections keep working.
 */
@Injectable()
export class LocalStorageService implements StorageProvider {
  private readonly baseDir: string;
  private readonly useS3 = (process.env.STORAGE_DRIVER || 'local').toLowerCase() === 's3';
  private s3?: { client: any; sdk: any; bucket: string };

  constructor() {
    this.baseDir = path.resolve(process.env.UPLOAD_DIR || './uploads');
  }

  private getS3() {
    if (this.s3) return this.s3;
    let sdk: any;
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      sdk = require('@aws-sdk/client-s3');
    } catch {
      throw new Error('STORAGE_DRIVER=s3 requires: npm i @aws-sdk/client-s3 -w @applypilot/api');
    }
    const bucket = process.env.S3_BUCKET;
    if (!bucket) throw new Error('S3_BUCKET is not set');
    const client = new sdk.S3Client({
      region: process.env.S3_REGION || 'auto',
      endpoint: process.env.S3_ENDPOINT || undefined,
      forcePathStyle: Boolean(process.env.S3_ENDPOINT),
    });
    this.s3 = { client, sdk, bucket };
    return this.s3;
  }

  async save(buffer: Buffer, originalName: string, folder = 'resumes'): Promise<StoredFile> {
    if (this.useS3) {
      const { client, sdk, bucket } = this.getS3();
      const ext = path.extname(originalName).replace(/[^a-zA-Z0-9.]/g, '').toLowerCase();
      const key = `${folder}/${randomUUID()}${ext}`;
      await client.send(new sdk.PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer }));
      return { storagePath: key, size: buffer.length };
    }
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
    if (this.useS3) {
      const { client, sdk, bucket } = this.getS3();
      const out = await client.send(new sdk.GetObjectCommand({ Bucket: bucket, Key: storagePath }));
      return Buffer.from(await out.Body.transformToByteArray());
    }
    const fullPath = path.resolve(this.baseDir, storagePath);
    if (fullPath !== this.baseDir && !fullPath.startsWith(this.baseDir + path.sep)) {
      throw new Error('Invalid storage path');
    }
    return fs.readFile(fullPath);
  }

  async delete(storagePath: string): Promise<void> {
    if (this.useS3) {
      const { client, sdk, bucket } = this.getS3();
      await client.send(new sdk.DeleteObjectCommand({ Bucket: bucket, Key: storagePath })).catch(() => undefined);
      return;
    }
    const fullPath = path.resolve(this.baseDir, storagePath);
    if (fullPath !== this.baseDir && !fullPath.startsWith(this.baseDir + path.sep)) {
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
