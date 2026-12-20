import { PrismaClient, JobSourceType } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const sources: Array<{ name: string; sourceType: JobSourceType; baseUrl: string }> = [
    { name: 'Greenhouse', sourceType: 'GREENHOUSE', baseUrl: 'https://boards-api.greenhouse.io/v1' },
    { name: 'Lever', sourceType: 'LEVER', baseUrl: 'https://api.lever.co/v0/postings' },
    { name: 'Ashby', sourceType: 'ASHBY', baseUrl: 'https://api.ashbyhq.com/posting-api' },
    { name: 'Workday', sourceType: 'WORKDAY', baseUrl: 'https://myworkdayjobs.com' },
    { name: 'LinkedIn', sourceType: 'LINKEDIN', baseUrl: 'https://www.linkedin.com/jobs' },
    { name: 'Manual', sourceType: 'MANUAL', baseUrl: 'https://applypilot.local' },
  ];

  for (const src of sources) {
    await prisma.jobSource.upsert({
      where: { sourceType_name: { sourceType: src.sourceType, name: src.name } },
      update: { baseUrl: src.baseUrl, isActive: true },
      create: { ...src, isActive: true },
    });
  }

  const isProd = process.env.NODE_ENV === 'production';
  const demoPassword = process.env.SEED_DEMO_PASSWORD || '';
  if (!isProd && demoPassword) {
    const demoEmail = process.env.SEED_DEMO_EMAIL || 'demo@applyjobs.local';
    const existing = await prisma.user.findUnique({ where: { email: demoEmail } });
    if (!existing) {
      const passwordHash = await bcrypt.hash(demoPassword, 12);
    const user = await prisma.user.create({
      data: {
        email: demoEmail,
        passwordHash,
        settings: {
          create: {
            automationMode: 'APPROVAL',
            aiProvider: 'auto',
          },
        },
        profiles: {
          create: {
            fullName: 'Alex Rivera',
            email: demoEmail,
            phone: '+1-555-0142',
            location: 'San Francisco, CA',
            linkedinUrl: 'https://linkedin.com/in/alexrivera-dev',
            githubUrl: 'https://github.com/alexrivera-dev',
            portfolioUrl: 'https://alexrivera.dev',
            currentDesignation: 'Senior Full-Stack Engineer',
            experienceYears: 5,
            expectedSalary: '$165,000',
            noticePeriod: '2 weeks',
            isDefault: true,
            preferences: {
              preferredJobLocations: ['San Francisco, CA', 'Remote'],
              preferredEmploymentTypes: ['Full-time'],
              preferredWorkModes: ['Remote', 'Hybrid'],
              targetRoles: ['Full-Stack Engineer', 'Backend Engineer'],
            },
          },
        },
      },
      include: { profiles: true },
    });

    const profile = user.profiles[0];
    const seedSkills = ['TypeScript', 'React', 'Next.js', 'Node.js', 'NestJS', 'PostgreSQL', 'Docker', 'Redis'];
    for (const skillName of seedSkills) {
      const skill = await prisma.skill.upsert({
        where: { name: skillName },
        update: {},
        create: { name: skillName },
      });
      await prisma.profileSkill.upsert({
        where: { profileId_skillId: { profileId: profile.id, skillId: skill.id } },
        update: {},
        create: { profileId: profile.id, skillId: skill.id, proficiency: 'Advanced', yearsOfExperience: 4 },
      });
    }

    await prisma.education.create({
      data: {
        profileId: profile.id,
        institution: 'University of California, Berkeley',
        degree: "Bachelor's Degree",
        fieldOfStudy: 'Computer Science',
        startDate: 'September 2016',
        endDate: 'May 2020',
      },
    });
  } else {
    await prisma.userSetting.updateMany({
      where: { userId: existing.id, aiProvider: 'mock' },
      data: { aiProvider: 'auto' },
    });
    const existingProfile = await prisma.candidateProfile.findFirst({
      where: { userId: existing.id },
      include: { educations: true },
    });
    if (existingProfile && existingProfile.educations.length === 0) {
      await prisma.education.create({
        data: {
          profileId: existingProfile.id,
          institution: 'University of California, Berkeley',
          degree: "Bachelor's Degree",
          fieldOfStudy: 'Computer Science',
          startDate: 'September 2016',
          endDate: 'May 2020',
        },
      });
    }
  }

  const greenhouse = await prisma.jobSource.findFirst({ where: { sourceType: 'GREENHOUSE' } });
  const lever = await prisma.jobSource.findFirst({ where: { sourceType: 'LEVER' } });
  const ashby = await prisma.jobSource.findFirst({ where: { sourceType: 'ASHBY' } });

  const sampleJobs = [
    {
      sourceId: greenhouse?.id,
      externalJobId: 'gh-demo-1001',
      companyName: 'Acme Cloud',
      title: 'Senior Full-Stack Engineer (TypeScript / Next.js)',
      description:
        'Build scalable SaaS products using TypeScript, React, Next.js, Node.js, PostgreSQL, and Docker. Experience with Kubernetes and Terraform is a plus.',
      location: 'San Francisco, CA (Hybrid)',
      employmentType: 'Full-time',
      workMode: 'Hybrid',
      salaryMin: 160000,
      salaryMax: 195000,
      currency: 'USD',
      applicationUrl: 'https://boards.greenhouse.io/acmecloud/jobs/1001',
    },
    {
      sourceId: lever?.id,
      externalJobId: 'lv-demo-2002',
      companyName: 'VectorLabs AI',
      title: 'Backend Platform Engineer (NestJS & PostgreSQL)',
      description:
        'Architect reliable APIs with Node.js, NestJS, TypeScript, PostgreSQL, Redis, and BullMQ. Distributed queues and observability experience preferred.',
      location: 'Remote',
      employmentType: 'Full-time',
      workMode: 'Remote',
      salaryMin: 155000,
      salaryMax: 185000,
      currency: 'USD',
      applicationUrl: 'https://jobs.lever.co/vectorlabs/2002',
    },
    {
      sourceId: ashby?.id,
      externalJobId: 'ab-demo-3003',
      companyName: 'Pulse Systems',
      title: 'Frontend Staff Engineer (React / Design Systems)',
      description:
        'Lead UI architecture in React, TypeScript, Tailwind CSS, and GraphQL. Collaborate closely with product design on high-craft web workflows.',
      location: 'New York, NY (Remote eligible)',
      employmentType: 'Full-time',
      workMode: 'Remote',
      salaryMin: 170000,
      salaryMax: 210000,
      currency: 'USD',
      applicationUrl: 'https://jobs.ashbyhq.com/pulsesystems/3003',
    },
  ];

  for (const job of sampleJobs) {
    if (!job.sourceId || !job.externalJobId) continue;
    await prisma.job.upsert({
      where: {
        sourceId_externalJobId: {
          sourceId: job.sourceId,
          externalJobId: job.externalJobId,
        },
      },
      update: {},
      create: {
        sourceId: job.sourceId,
        externalJobId: job.externalJobId,
        companyName: job.companyName,
        title: job.title,
        description: job.description,
        location: job.location,
        employmentType: job.employmentType,
        workMode: job.workMode,
        salaryMin: job.salaryMin,
        salaryMax: job.salaryMax,
        currency: job.currency,
        applicationUrl: job.applicationUrl,
        postedAt: new Date(),
      },
    });
  }

  } else {
    console.log('Skipping demo user & sample jobs (set SEED_DEMO_PASSWORD outside production to seed them).');
  }

  const adminEmail = (process.env.SEED_ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || '';
  if (adminEmail && adminPassword) {
    if (isProd && adminPassword.length < 12) {
      throw new Error('SEED_ADMIN_PASSWORD must be at least 12 characters in production.');
    }
    const adminPasswordHash = await bcrypt.hash(adminPassword, 12);
    await prisma.user.upsert({
      where: { email: adminEmail },
      update: {
        passwordHash: adminPasswordHash,
        role: 'ADMIN',
        authProvider: 'LOCAL',
        displayName: 'Platform Admin',
        isActive: true,
      },
      create: {
        email: adminEmail,
        passwordHash: adminPasswordHash,
        role: 'ADMIN',
        authProvider: 'LOCAL',
        displayName: 'Platform Admin',
        isActive: true,
        settings: {
          create: {
            automationMode: 'APPROVAL',
            aiProvider: 'auto',
          },
        },
      },
    });
  } else {
    console.log('Skipping admin upsert (set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD to create/update an admin).');
  }

  console.log('Seed completed successfully.');
}

main()
  .catch((err) => {
    console.error('Seed error:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
