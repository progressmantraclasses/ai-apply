import { createHmac } from 'crypto';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  buildImageKitSignedUrl,
  LocalStorageService,
  parseImageKitStoragePath,
} from '../src/storage/storage.module';

describe('storage helpers', () => {
  it('parses imagekit:<fileId>:<filePath> references safely', () => {
    expect(parseImageKitStoragePath('imagekit:abc123:/applyjobs/resumes/u1/cv.pdf')).toEqual({
      fileId: 'abc123',
      filePath: '/applyjobs/resumes/u1/cv.pdf',
    });
    expect(parseImageKitStoragePath('imagekit:abc123:applyjobs/cv.pdf')).toEqual({
      fileId: 'abc123',
      filePath: '/applyjobs/cv.pdf',
    });
    expect(parseImageKitStoragePath('resumes/u1/cv.pdf')).toBeNull();
    expect(parseImageKitStoragePath('imagekit::/missing-id.pdf')).toBeNull();
  });

  it('builds ImageKit HMAC-SHA1 signed URLs matching official spec', () => {
    const url = buildImageKitSignedUrl({
      urlEndpoint: 'https://ik.imagekit.io/demo/',
      filePath: '/applyjobs/resumes/u1/cv.pdf',
      privateKey: 'private_test_key',
      expiresInSeconds: 300,
      nowEpochSeconds: 1_700_000_000,
    });
    const expectedSig = createHmac('sha1', 'private_test_key')
      .update('applyjobs/resumes/u1/cv.pdf1700000300')
      .digest('hex');
    expect(url).toBe(`https://ik.imagekit.io/demo/applyjobs/resumes/u1/cv.pdf?ik-t=1700000300&ik-s=${expectedSig}`);
  });
});

describe('LocalStorageService local driver', () => {
  const origEnv = { ...process.env };
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applyjobs-storage-'));
    process.env.STORAGE_DRIVER = 'local';
    process.env.UPLOAD_DIR = tmpDir;
  });

  afterEach(async () => {
    process.env = { ...origEnv };
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('saves, reads, deletes locally and blocks path traversal', async () => {
    const svc = new LocalStorageService();
    const saved = await svc.save(Buffer.from('%PDF-1.4 test'), 'resume.pdf', 'resumes/u1');
    expect(saved.storagePath).toMatch(/^resumes\/u1\/.+\.pdf$/);
    expect((await svc.read(saved.storagePath)).toString()).toBe('%PDF-1.4 test');
    await svc.delete(saved.storagePath);
    await expect(svc.read(saved.storagePath)).rejects.toThrow();
    await expect(svc.read('../secret.txt')).rejects.toThrow('Invalid storage path');
  });
});

describe('LocalStorageService imagekit driver', () => {
  const origEnv = { ...process.env };
  const origFetch = global.fetch;

  beforeEach(() => {
    process.env.STORAGE_DRIVER = 'imagekit';
    process.env.IMAGEKIT_PRIVATE_KEY = 'private_test_123';
    process.env.IMAGEKIT_URL_ENDPOINT = 'https://ik.imagekit.io/applyjobs/';
    process.env.IMAGEKIT_FOLDER = '/applyjobs';
    process.env.IMAGEKIT_PRIVATE_FILES = 'true';
  });

  afterEach(() => {
    process.env = { ...origEnv };
    global.fetch = origFetch;
  });

  it('uploads private files, reads via signed URL, and deletes via fileId', async () => {
    const calls: Array<{ url: string; method?: string; auth?: string; body?: unknown }> = [];
    global.fetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = init?.headers as Record<string, string> | undefined;
      calls.push({ url, method: init?.method, auth: headers?.Authorization, body: init?.body });
      if (url === 'https://upload.imagekit.io/api/v1/files/upload') {
        return new Response(
          JSON.stringify({ fileId: 'ik_file_42', filePath: '/applyjobs/resumes/u1/abc.pdf', size: 13 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('https://ik.imagekit.io/applyjobs/applyjobs/resumes/u1/abc.pdf?ik-t=')) {
        return new Response(Buffer.from('%PDF-1.4 prod'), { status: 200 });
      }
      if (url === 'https://api.imagekit.io/v1/files/ik_file_42' && init?.method === 'DELETE') {
        return new Response('', { status: 204 });
      }
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;

    const svc = new LocalStorageService();
    const saved = await svc.save(Buffer.from('%PDF-1.4 prod'), 'cv.pdf', 'resumes/u1');
    expect(saved.storagePath).toBe('imagekit:ik_file_42:/applyjobs/resumes/u1/abc.pdf');
    expect(calls[0].auth).toBe(`Basic ${Buffer.from('private_test_123:').toString('base64')}`);
    const uploadedForm = calls[0].body as FormData;
    expect(uploadedForm.get('isPrivateFile')).toBe('true');
    expect(uploadedForm.get('folder')).toBe('/applyjobs/resumes/u1');

    const bytes = await svc.read(saved.storagePath);
    expect(bytes.toString()).toBe('%PDF-1.4 prod');
    expect(calls[1].url).toContain('ik-s=');

    await svc.delete(saved.storagePath);
    expect(calls[2]).toMatchObject({
      url: 'https://api.imagekit.io/v1/files/ik_file_42',
      method: 'DELETE',
    });
  });

  it('throws clearly when ImageKit credentials are missing', async () => {
    delete process.env.IMAGEKIT_PRIVATE_KEY;
    const svc = new LocalStorageService();
    await expect(svc.save(Buffer.from('x'), 'a.pdf')).rejects.toThrow(/IMAGEKIT_PRIVATE_KEY/);
  });
});
