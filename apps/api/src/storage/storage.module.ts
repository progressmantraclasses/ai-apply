import { Global, Injectable, Module } from '@nestjs/common';
import { createHmac, randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';

export interface StoredFile {
  storagePath: string;
  size: number;
}

export interface StorageProvider {
  save(buffer: Buffer, originalName: string, folder?: string): Promise<StoredFile>;
  read(storagePath: string): Promise<Buffer>;
  delete(storagePath: string): Promise<void>;
}

const IMAGEKIT_PREFIX = 'imagekit:';

export function parseImageKitStoragePath(storagePath: string): { fileId: string; filePath: string } | null {
  if (!storagePath.startsWith(IMAGEKIT_PREFIX)) return null;
  const rest = storagePath.slice(IMAGEKIT_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep < 1 || sep === rest.length - 1) return null;
  const fileId = rest.slice(0, sep).trim();
  const filePath = rest.slice(sep + 1).trim();
  if (!fileId || !filePath) return null;
  return { fileId, filePath: filePath.startsWith('/') ? filePath : `/${filePath}` };
}

/**
 * Generates an official ImageKit HMAC-SHA1 signed URL for private files (e.g. user resumes).
 * Formula matches ImageKit docs: HMAC-SHA1(privateKey, relativePathWithoutLeadingSlash + expiryTimestamp).
 */
export function buildImageKitSignedUrl(params: {
  urlEndpoint: string;
  filePath: string;
  privateKey: string;
  expiresInSeconds?: number;
  nowEpochSeconds?: number;
}): string {
  const endpoint = params.urlEndpoint.trim().replace(/\/+$/, '') + '/';
  const relPath = params.filePath.trim().replace(/^\/+/, '');
  const fullUrl = `${endpoint}${relPath}`;
  const expiry = (params.nowEpochSeconds ?? Math.floor(Date.now() / 1000)) + (params.expiresInSeconds ?? 300);
  const strToSign = `${fullUrl.replace(endpoint, '')}${expiry}`;
  const signature = createHmac('sha1', params.privateKey).update(strToSign).digest('hex');
  return `${fullUrl}?ik-t=${expiry}&ik-s=${signature}`;
}

/**
 * Storage facade supporting three drivers selected via STORAGE_DRIVER:
 *  - local (default): local disk under UPLOAD_DIR (recommended for local dev)
 *  - imagekit: ImageKit REST API with private files & short-lived signed URLs (zero extra npm deps)
 *  - s3: S3 / R2 / Supabase Storage S3 (requires `npm i @aws-sdk/client-s3 -w @applypilot/api`)
 * Keeps the LocalStorageService class name so existing NestJS injections keep working unchanged.
 */
@Injectable()
export class LocalStorageService implements StorageProvider {
  private readonly baseDir: string;
  private readonly driver: 'local' | 'imagekit' | 's3';
  private s3?: { client: any; sdk: any; bucket: string };

  constructor() {
    this.baseDir = path.resolve(process.env.UPLOAD_DIR || './uploads');
    const rawDriver = (process.env.STORAGE_DRIVER || 'local').trim().toLowerCase();
    this.driver = rawDriver === 'imagekit' ? 'imagekit' : rawDriver === 's3' ? 's3' : 'local';
  }

  private getImageKitConfig() {
    const privateKey = (process.env.IMAGEKIT_PRIVATE_KEY || '').trim();
    const urlEndpoint = (process.env.IMAGEKIT_URL_ENDPOINT || '').trim().replace(/\/+$/, '');
    const baseFolder = ('/' + (process.env.IMAGEKIT_FOLDER || '/applyjobs').trim()).replace(/\/+/g, '/').replace(/\/$/, '');
    const isProd = process.env.NODE_ENV === 'production';
    const isPrivateFile = isProd
      ? true
      : (process.env.IMAGEKIT_PRIVATE_FILES || 'true').trim().toLowerCase() !== 'false';
    if (!privateKey || !urlEndpoint) {
      throw new Error('STORAGE_DRIVER=imagekit requires IMAGEKIT_PRIVATE_KEY and IMAGEKIT_URL_ENDPOINT to be set.');
    }
    const authHeader = `Basic ${Buffer.from(`${privateKey}:`).toString('base64')}`;
    return { privateKey, urlEndpoint, baseFolder, isPrivateFile, authHeader };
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
    const safeExt = path.extname(originalName).replace(/[^a-zA-Z0-9.]/g, '').toLowerCase();
    const fileName = `${randomUUID()}${safeExt}`;

    if (this.driver === 'imagekit') {
      const cfg = this.getImageKitConfig();
      const safeFolder = folder.replace(/^\/+|\/+$/g, '').replace(/\.\./g, '').replace(/\/+/g, '/');
      const targetFolder = safeFolder ? `${cfg.baseFolder}/${safeFolder}` : cfg.baseFolder;

      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(buffer)]), fileName);
      form.append('fileName', fileName);
      form.append('folder', targetFolder);
      form.append('useUniqueFileName', 'true');
      form.append('isPrivateFile', cfg.isPrivateFile ? 'true' : 'false');

      const res = await fetch('https://upload.imagekit.io/api/v1/files/upload', {
        method: 'POST',
        headers: { Authorization: cfg.authHeader },
        body: form,
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`ImageKit upload failed (${res.status}): ${errText.slice(0, 200)}`);
      }
      const data = (await res.json()) as { fileId?: string; filePath?: string; size?: number };
      if (!data.fileId || !data.filePath) {
        throw new Error('ImageKit upload response missing fileId or filePath.');
      }
      const normPath = data.filePath.startsWith('/') ? data.filePath : `/${data.filePath}`;
      return {
        storagePath: `${IMAGEKIT_PREFIX}${data.fileId}:${normPath}`,
        size: typeof data.size === 'number' ? data.size : buffer.length,
      };
    }

    if (this.driver === 's3') {
      const { client, sdk, bucket } = this.getS3();
      const key = `${folder}/${fileName}`;
      const contentType =
        safeExt === '.docx'
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : safeExt === '.pdf'
            ? 'application/pdf'
            : 'application/octet-stream';
      await client.send(
        new sdk.PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: buffer,
          ContentType: contentType,
          ServerSideEncryption: 'AES256',
        }),
      );
      return { storagePath: key, size: buffer.length };
    }

    const dirPath = path.resolve(this.baseDir, folder);
    if (dirPath !== this.baseDir && !dirPath.startsWith(this.baseDir + path.sep)) {
      throw new Error('Invalid storage folder');
    }
    await fs.mkdir(dirPath, { recursive: true });
    const fullPath = path.join(dirPath, fileName);
    await fs.writeFile(fullPath, buffer);
    return {
      storagePath: path.relative(this.baseDir, fullPath).replace(/\\/g, '/'),
      size: buffer.length,
    };
  }

  async read(storagePath: string): Promise<Buffer> {
    const ikRef = parseImageKitStoragePath(storagePath);
    if (ikRef) {
      const cfg = this.getImageKitConfig();
      const signedUrl = buildImageKitSignedUrl({
        urlEndpoint: cfg.urlEndpoint,
        filePath: ikRef.filePath,
        privateKey: cfg.privateKey,
        expiresInSeconds: 300,
      });
      let res = await fetch(signedUrl, { signal: AbortSignal.timeout(20_000) });
      if (res.status === 401 || res.status === 403) {
        // Fallback: fetch latest filePath via authenticated metadata API and re-sign
        const metaRes = await fetch(`https://api.imagekit.io/v1/files/${encodeURIComponent(ikRef.fileId)}/details`, {
          headers: { Authorization: cfg.authHeader },
          signal: AbortSignal.timeout(10_000),
        });
        if (metaRes.ok) {
          const meta = (await metaRes.json()) as { filePath?: string };
          if (meta.filePath) {
            const retryUrl = buildImageKitSignedUrl({
              urlEndpoint: cfg.urlEndpoint,
              filePath: meta.filePath,
              privateKey: cfg.privateKey,
              expiresInSeconds: 300,
            });
            res = await fetch(retryUrl, { signal: AbortSignal.timeout(20_000) });
          }
        }
      }
      if (!res.ok) {
        throw new Error(`ImageKit download failed (${res.status}) for file ${ikRef.fileId}`);
      }
      return Buffer.from(await res.arrayBuffer());
    }

    if (this.driver === 's3') {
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
    const ikRef = parseImageKitStoragePath(storagePath);
    if (ikRef) {
      const cfg = this.getImageKitConfig();
      const res = await fetch(`https://api.imagekit.io/v1/files/${encodeURIComponent(ikRef.fileId)}`, {
        method: 'DELETE',
        headers: { Authorization: cfg.authHeader },
        signal: AbortSignal.timeout(15_000),
      }).catch(() => null);
      if (res && !res.ok && res.status !== 404) {
        throw new Error(`ImageKit delete failed (${res.status}) for file ${ikRef.fileId}`);
      }
      return;
    }

    if (this.driver === 's3') {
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
