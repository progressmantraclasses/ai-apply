/**
 * Fills job_type / career_level / experience columns for jobs saved before they existed.
 *   DOTENV_CONFIG_PATH=../../.env npx ts-node --transpile-only -r dotenv/config scripts/backfill-job-levels.ts
 * Safe to run again: it only touches jobs whose job_type is still null.
 */
import { PrismaClient } from '@prisma/client';
import { jobLevelData } from '../src/jobs/job-filter';

async function main() {
  const prisma = new PrismaClient();
  let done = 0;
  const counts: Record<string, number> = {};
  for (;;) {
    const batch = await prisma.job.findMany({ where: { jobType: null }, select: { id: true, title: true, description: true, employmentType: true }, take: 200 });
    if (!batch.length) break;
    for (const j of batch) {
      const data = jobLevelData(j);
      counts[`${data.jobType}/${data.careerLevel}`] = (counts[`${data.jobType}/${data.careerLevel}`] ?? 0) + 1;
      await prisma.job.update({ where: { id: j.id }, data });
      done++;
    }
  }
  console.log(`Backfilled ${done} jobs`);
  console.table(counts);
  await prisma.$disconnect();
}

void main();
