import { JwtService } from '@nestjs/jwt';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { AuthService } from '../src/auth/auth.service';
import type { PrismaService } from '../src/prisma/prisma.module';

describe('AuthService', () => {
  const createMockPrisma = () => {
    const users: Array<Record<string, unknown>> = [];
    const refreshTokens: Array<Record<string, unknown>> = [];
    const tx = {
      user: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const user = {
            id: 'user-uuid-1',
            email: data.email,
            passwordHash: data.passwordHash,
            role: data.role ?? 'USER',
            authProvider: data.authProvider ?? 'LOCAL',
            displayName: data.displayName ?? null,
            avatarUrl: data.avatarUrl ?? null,
            isActive: true,
            createdAt: new Date(),
            settings: { automationMode: 'APPROVAL', aiProvider: 'mock', preferences: null },
          };
          users.push(user);
          return user;
        }),
      },
    };
    return {
      user: {
        findUnique: jest.fn(async ({ where }: { where: { email?: string; id?: string } }) =>
          users.find((u) => (where.email ? u.email === where.email : u.id === where.id)) ?? null,
        ),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const u = users.find((item) => item.id === where.id);
          if (u) Object.assign(u, data);
          return u;
        }),
      },
      subscription: {
        findFirst: jest.fn(async () => null),
      },
      refreshToken: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const token = { id: 'rt-1', revokedAt: null, ...data };
          refreshTokens.push(token);
          return token;
        }),
        findUnique: jest.fn(async ({ where }: { where: { tokenHash: string } }) => {
          const rt = refreshTokens.find((r) => r.tokenHash === where.tokenHash);
          if (!rt) return null;
          return { ...rt, user: users[0] };
        }),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const rt = refreshTokens.find((r) => r.id === where.id);
          if (rt) Object.assign(rt, data);
          return rt;
        }),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaService;
  };

  it('registers a new user, hashes password, and prevents duplicate email', async () => {
    const prisma = createMockPrisma();
    const jwt = new JwtService();
    const service = new AuthService(prisma, jwt);

    const res = await service.register({ email: 'Test@Example.com', password: 'Password123!' });
    expect(res.user.email).toBe('test@example.com');
    expect(res.accessToken).toBeTruthy();
    expect(res.refreshToken).toBeTruthy();

    await expect(
      service.register({ email: 'test@example.com', password: 'Password123!' }),
    ).rejects.toThrow(ConflictException);
  });

  it('logs in valid user, rejects invalid password, and rotates refresh token', async () => {
    const prisma = createMockPrisma();
    const jwt = new JwtService();
    const service = new AuthService(prisma, jwt);

    const reg = await service.register({ email: 'jane@example.com', password: 'StrongPassword1!' });
    const storedUser = await (prisma.user.findUnique as jest.Mock)({ where: { email: 'jane@example.com' } });
    expect(await bcrypt.compare('StrongPassword1!', storedUser.passwordHash)).toBe(true);

    const loginRes = await service.login({ email: 'jane@example.com', password: 'StrongPassword1!' });
    expect(loginRes.accessToken).toBeTruthy();

    await expect(
      service.login({ email: 'jane@example.com', password: 'WrongPassword!' }),
    ).rejects.toThrow(UnauthorizedException);

    const rotated = await service.refresh(reg.refreshToken);
    expect(rotated.refreshToken).not.toBe(reg.refreshToken);
  }, 20000);
});
