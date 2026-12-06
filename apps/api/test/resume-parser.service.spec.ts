import { ResumeParserService } from '../src/resumes/resume-parser.service';

describe('ResumeParserService', () => {
  const parser = new ResumeParserService();

  it('extracts contact details, skills, experience years, and education without fabrication', () => {
    const sampleText = `
Jane Doe
jane.doe@example.com | +1-415-555-0199
https://linkedin.com/in/janedoe | https://github.com/janedoe
Senior Software Engineer with 6 years of experience building distributed backend services.
Skills: TypeScript, React, Node.js, NestJS, PostgreSQL, Docker, Redis
Education: B.S. in Computer Science, University of California
Experience: Staff Software Engineer at CloudCorp
    `.trim();

    const result = parser.parseStructuredText(sampleText);

    expect(result.fullName).toBe('Jane Doe');
    expect(result.email).toBe('jane.doe@example.com');
    expect(result.linkedinUrl).toBe('https://linkedin.com/in/janedoe');
    expect(result.githubUrl).toBe('https://github.com/janedoe');
    expect(result.experienceYears).toBe(6);
    expect(result.skills).toEqual(
      expect.arrayContaining(['TypeScript', 'React', 'Node.js', 'NestJS', 'PostgreSQL', 'Docker', 'Redis']),
    );
    expect(result.educations.length).toBeGreaterThan(0);
    expect(result.experiences.length).toBeGreaterThan(0);
  });
});
