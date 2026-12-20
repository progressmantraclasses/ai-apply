import { extractJdKeywords } from '../ai/quality/skills';

export interface PrepQuestion {
  category: 'HR' | 'TECHNICAL' | 'PROJECT' | 'COMPANY' | 'SITUATIONAL';
  question: string;
  tip: string;
}

const SKILL_QUESTIONS: Record<string, Array<[string, string]>> = {
  python: [['What is the difference between a list and a tuple in Python?', 'Mention mutability, use cases, and performance.'], ['Explain decorators or generators with a small example.', 'Walk through one real example you have written.']],
  java: [['What is the difference between an abstract class and an interface?', 'Cover multiple inheritance and default methods.'], ['How does the JVM manage memory?', 'Heap, stack, garbage collection basics.']],
  javascript: [['Explain closures and the event loop.', 'Use a counter example and the call stack/queue.'], ['What is the difference between var, let and const?', 'Scope, hoisting and reassignment.']],
  react: [['What are hooks and why were they introduced?', 'Name useState and useEffect with one real use.'], ['How do you avoid unnecessary re-renders?', 'Keys, memoisation, state placement.']],
  typescript: [['What do generics give you in TypeScript?', 'Give a reusable function example.']],
  sql: [['Explain INNER JOIN vs LEFT JOIN.', 'Use two small tables as an example.'], ['What is the difference between WHERE and HAVING?', 'Row filter vs group filter.']],
  'node.js': [['How does Node.js handle concurrency with a single thread?', 'Event loop and non-blocking I/O.']],
  docker: [['What is the difference between an image and a container?', 'Template vs running instance.']],
  git: [['Explain merge vs rebase.', 'History shape and when each is safer.']],
  aws: [['What is the difference between EC2 and Lambda?', 'Servers you manage vs event-driven functions.']],
  mongodb: [['When would you pick MongoDB over a relational database?', 'Flexible schema, document access patterns.']],
  'machine learning': [['Explain overfitting and how to reduce it.', 'Regularisation, more data, cross-validation.']],
  excel: [['What is the difference between VLOOKUP and INDEX-MATCH?', 'Flexibility and column-order limits.']],
};

export function buildInterviewPrep(params: {
  title: string;
  company: string;
  description: string;
  isInternship: boolean;
  candidateProjects?: string[];
}): { questions: PrepQuestion[]; focusSkills: string[]; checklist: string[] } {
  const kw = extractJdKeywords(`${params.title}\n${params.description}`);
  const focus = kw.mustHave.slice(0, 6);
  const questions: PrepQuestion[] = [
    { category: 'HR', question: 'Tell me about yourself.', tip: 'Keep it to 60-90 seconds: education, one or two proof points, why this role.' },
    { category: 'COMPANY', question: `Why do you want to join ${params.company}?`, tip: `Read ${params.company}'s careers and about pages and mention one specific product, team or value.` },
    { category: 'HR', question: `Why are you a good fit for the ${params.title} role?`, tip: 'Match two of the posting’s must-have skills to something you have actually built or done.' },
    { category: 'SITUATIONAL', question: 'Describe a time you had to learn something quickly.', tip: 'Use Situation, Action, Result. Pick a project or exam, not a vague story.' },
    { category: 'SITUATIONAL', question: 'Tell me about a disagreement in a team and how you handled it.', tip: 'Show listening and a calm outcome.' },
  ];
  for (const skill of focus) {
    for (const [q, tip] of SKILL_QUESTIONS[skill.toLowerCase()] ?? []) questions.push({ category: 'TECHNICAL', question: q, tip });
  }
  for (const p of (params.candidateProjects ?? []).slice(0, 2)) {
    questions.push({ category: 'PROJECT', question: `Walk me through your project "${p}". What was the hardest problem and how did you solve it?`, tip: 'Cover the goal, your part, the stack, one challenge and the result.' });
  }
  if (!params.candidateProjects?.length) {
    questions.push({ category: 'PROJECT', question: 'Tell me about a project you are proud of.', tip: 'Pick one with a clear outcome you can explain end to end.' });
  }
  const checklist = [
    `Read the full job description for ${params.title} and underline the must-have skills.`,
    `Revise: ${focus.length ? focus.join(', ') : 'the core skills in the posting'}.`,
    `Prepare two questions to ask the interviewer about the team and the first 90 days.`,
    params.isInternship ? 'Be ready to explain what you want to learn and your availability dates.' : 'Be ready with your expected CTC range and notice period or start date.',
    'Test your camera, microphone and internet 15 minutes before an online round.',
  ];
  return { questions, focusSkills: focus, checklist };
}
