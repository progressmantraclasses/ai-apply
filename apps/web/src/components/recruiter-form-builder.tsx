'use client';

import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Copy,
  Eye,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { CustomQuestionField, CustomQuestionType } from '@applypilot/shared-types';
import { Badge, Button, Card, Input, Textarea } from './ui';

export const QUESTION_TYPE_LABELS: Array<{ type: CustomQuestionType; label: string }> = [
  { type: 'SHORT_TEXT', label: 'Short Answer' },
  { type: 'PARAGRAPH', label: 'Paragraph (Long Answer)' },
  { type: 'MULTIPLE_CHOICE', label: 'Multiple Choice (Radio)' },
  { type: 'CHECKBOXES', label: 'Checkboxes (Multi-Select)' },
  { type: 'DROPDOWN', label: 'Dropdown Select' },
  { type: 'LINEAR_SCALE', label: 'Linear Scale (1–5 / 1–10)' },
  { type: 'YES_NO', label: 'Yes / No' },
  { type: 'DATE', label: 'Date Picker' },
  { type: 'LINK', label: 'Portfolio / URL Link' },
  { type: 'NUMBER', label: 'Number' },
];

const QUICK_PRESETS: Array<{ label: string; build: () => CustomQuestionField }> = [
  {
    label: '+ Why this role?',
    build: () => ({
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: 'Why are you excited to join our startup for this role?',
      description: 'Share 2-3 lines on relevant projects or impact.',
      type: 'PARAGRAPH',
      required: true,
      placeholder: 'Explain your interest and relevant experience...',
    }),
  },
  {
    label: '+ Notice / Joining',
    build: () => ({
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: 'Earliest available joining date',
      type: 'DATE',
      required: true,
    }),
  },
  {
    label: '+ GitHub / Portfolio',
    build: () => ({
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: 'GitHub / Portfolio / Live Project Link',
      description: 'Paste a URL showcasing your best shipped work.',
      type: 'LINK',
      required: true,
      placeholder: 'https://github.com/username',
    }),
  },
  {
    label: '+ Skills Checkboxes',
    build: () => ({
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: 'Which of these stacks have you built production projects with?',
      type: 'CHECKBOXES',
      required: true,
      options: ['TypeScript / React', 'Node.js / NestJS', 'PostgreSQL / SQL', 'Python / FastAPI'],
      allowOther: true,
    }),
  },
  {
    label: '+ Skill Rating (1-5)',
    build: () => ({
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: 'Rate your hands-on proficiency in the core tech stack',
      type: 'LINEAR_SCALE',
      required: true,
      scaleMin: 1,
      scaleMax: 5,
      scaleMinLabel: 'Beginner',
      scaleMaxLabel: 'Production Expert',
    }),
  },
  {
    label: '+ On-site / Relocate',
    build: () => ({
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: 'Are you comfortable working from our office or relocating?',
      type: 'YES_NO',
      required: true,
    }),
  },
];

function needsOptions(type: CustomQuestionType) {
  return type === 'MULTIPLE_CHOICE' || type === 'CHECKBOXES' || type === 'DROPDOWN';
}

export function createBlankQuestion(): CustomQuestionField {
  return {
    id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    label: 'Untitled Question',
    description: '',
    type: 'SHORT_TEXT',
    required: false,
    options: ['Option 1', 'Option 2'],
    scaleMin: 1,
    scaleMax: 5,
    scaleMinLabel: 'Low',
    scaleMaxLabel: 'High',
  };
}

/**
 * Reusable Google-Forms style renderer used BOTH in the Recruiter Live Preview
 * and inside the Candidate Apply Modal on /job-board.
 */
export function CustomQuestionFormRenderer({
  questions,
  values,
  onChange,
  errors = {},
}: {
  questions: CustomQuestionField[];
  values: Record<string, string>;
  onChange: (questionId: string, nextValue: string) => void;
  errors?: Record<string, string>;
}) {
  const [otherInputs, setOtherInputs] = useState<Record<string, string>>({});

  if (questions.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
        No custom screening questions added yet. Candidates will apply with 1 click using their profile & resume.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {questions.map((q, idx) => {
        const val = values[q.id] || '';
        const err = errors[q.id];
        const options = q.options && q.options.length > 0 ? q.options : ['Option 1'];

        return (
          <div
            key={q.id}
            className="rounded-xl border border-border bg-background/70 p-4 space-y-2.5"
          >
            <div className="space-y-0.5">
              <div className="text-sm font-medium text-foreground">
                <span>{idx + 1}. {q.label || 'Untitled Question'}</span>
                {q.required && <span className="ml-1 text-red-500">*</span>}
              </div>
              {q.description && (
                <p className="text-xs text-muted-foreground">{q.description}</p>
              )}
            </div>

            {q.type === 'SHORT_TEXT' && (
              <Input
                value={val}
                onChange={(e) => onChange(q.id, e.target.value)}
                placeholder={q.placeholder || 'Your short answer...'}
              />
            )}

            {q.type === 'PARAGRAPH' && (
              <Textarea
                rows={3}
                value={val}
                onChange={(e) => onChange(q.id, e.target.value)}
                placeholder={q.placeholder || 'Write a detailed response...'}
              />
            )}

            {q.type === 'NUMBER' && (
              <Input
                type="number"
                value={val}
                onChange={(e) => onChange(q.id, e.target.value)}
                placeholder={q.placeholder || 'Enter numeric value'}
              />
            )}

            {q.type === 'LINK' && (
              <Input
                type="url"
                value={val}
                onChange={(e) => onChange(q.id, e.target.value)}
                placeholder={q.placeholder || 'https://...'}
              />
            )}

            {q.type === 'DATE' && (
              <Input
                type="date"
                value={val}
                onChange={(e) => onChange(q.id, e.target.value)}
                className="max-w-xs"
              />
            )}

            {q.type === 'YES_NO' && (
              <div className="flex gap-2">
                {['Yes', 'No'].map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => onChange(q.id, opt)}
                    className={
                      val === opt
                        ? 'rounded-lg border border-primary bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground'
                        : 'rounded-lg border border-border bg-card px-4 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground'
                    }
                  >
                    {opt}
                  </button>
                ))}
              </div>
            )}

            {q.type === 'DROPDOWN' && (
              <select
                value={val}
                onChange={(e) => onChange(q.id, e.target.value)}
                className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
              >
                <option value="">Choose...</option>
                {options.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            )}

            {q.type === 'MULTIPLE_CHOICE' && (
              <div className="space-y-1.5">
                {options.map((opt) => (
                  <label
                    key={opt}
                    className="flex items-center gap-2.5 text-sm cursor-pointer rounded-md px-2 py-1 hover:bg-muted/50"
                  >
                    <input
                      type="radio"
                      name={`mc_${q.id}`}
                      checked={val === opt}
                      onChange={() => onChange(q.id, opt)}
                      className="accent-primary"
                    />
                    <span>{opt}</span>
                  </label>
                ))}
                {q.allowOther && (
                  <div className="flex items-center gap-2 px-2 py-1">
                    <input
                      type="radio"
                      name={`mc_${q.id}`}
                      checked={val.startsWith('Other:')}
                      onChange={() => onChange(q.id, `Other: ${otherInputs[q.id] || ''}`)}
                      className="accent-primary"
                    />
                    <span className="text-xs text-muted-foreground">Other:</span>
                    <Input
                      className="h-8 text-xs"
                      value={otherInputs[q.id] || ''}
                      placeholder="Specify..."
                      onChange={(e) => {
                        const txt = e.target.value;
                        setOtherInputs((p) => ({ ...p, [q.id]: txt }));
                        onChange(q.id, txt ? `Other: ${txt}` : '');
                      }}
                    />
                  </div>
                )}
              </div>
            )}

            {q.type === 'CHECKBOXES' && (
              <div className="space-y-1.5">
                {(() => {
                  const selected = val ? val.split(' | ').filter(Boolean) : [];
                  const toggle = (item: string) => {
                    const exists = selected.includes(item);
                    const next = exists
                      ? selected.filter((s) => s !== item)
                      : [...selected, item];
                    onChange(q.id, next.join(' | '));
                  };
                  return (
                    <>
                      {options.map((opt) => (
                        <label
                          key={opt}
                          className="flex items-center gap-2.5 text-sm cursor-pointer rounded-md px-2 py-1 hover:bg-muted/50"
                        >
                          <input
                            type="checkbox"
                            checked={selected.includes(opt)}
                            onChange={() => toggle(opt)}
                            className="h-4 w-4 accent-primary"
                          />
                          <span>{opt}</span>
                        </label>
                      ))}
                      {q.allowOther && (
                        <div className="flex items-center gap-2 px-2 py-1">
                          <span className="text-xs text-muted-foreground">Other:</span>
                          <Input
                            className="h-8 text-xs"
                            value={otherInputs[q.id] || ''}
                            placeholder="Add custom option..."
                            onChange={(e) => {
                              const txt = e.target.value;
                              const prevOther = otherInputs[q.id] ? `Other: ${otherInputs[q.id]}` : '';
                              setOtherInputs((p) => ({ ...p, [q.id]: txt }));
                              const base = selected.filter((s) => s !== prevOther && !s.startsWith('Other:'));
                              if (txt.trim()) base.push(`Other: ${txt.trim()}`);
                              onChange(q.id, base.join(' | '));
                            }}
                          />
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            )}

            {q.type === 'LINEAR_SCALE' && (
              <div className="space-y-1.5 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  {Array.from(
                    { length: Math.max(2, (q.scaleMax ?? 5) - (q.scaleMin ?? 1) + 1) },
                    (_, i) => String((q.scaleMin ?? 1) + i),
                  ).map((num) => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => onChange(q.id, num)}
                      className={
                        val === num
                          ? 'flex h-9 w-9 items-center justify-center rounded-full border border-primary bg-primary text-xs font-bold text-primary-foreground shadow-sm'
                          : 'flex h-9 w-9 items-center justify-center rounded-full border border-border bg-card text-xs font-medium hover:border-primary/50'
                      }
                    >
                      {num}
                    </button>
                  ))}
                </div>
                {(q.scaleMinLabel || q.scaleMaxLabel) && (
                  <div className="flex justify-between text-[11px] text-muted-foreground max-w-xs">
                    <span>{q.scaleMinLabel || ''}</span>
                    <span>{q.scaleMaxLabel || ''}</span>
                  </div>
                )}
              </div>
            )}

            {err && <p className="text-xs text-red-500">{err}</p>}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Split Google-Forms style Custom Question Builder (Left) + Real-time Interactive Preview (Right).
 */
export function RecruiterFormBuilder({
  questions,
  onChange,
  previewMeta,
}: {
  questions: CustomQuestionField[];
  onChange: (next: CustomQuestionField[]) => void;
  previewMeta: {
    title: string;
    companyName: string;
    location: string;
    workMode: string;
    employmentType: string;
    salaryMin: string;
    salaryMax: string;
    applicationMode: 'OUR_PLATFORM' | 'EXTERNAL_PORTAL';
    description: string;
  };
}) {
  const [previewValues, setPreviewValues] = useState<Record<string, string>>({});
  const [previewErrors, setPreviewErrors] = useState<Record<string, string>>({});
  const [previewValidMsg, setPreviewValidMsg] = useState<string | null>(null);

  const updateQuestion = (index: number, patch: Partial<CustomQuestionField>) => {
    const next = questions.map((q, i) => (i === index ? { ...q, ...patch } : q));
    onChange(next);
  };

  const moveQuestion = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= questions.length) return;
    const copy = [...questions];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    onChange(copy);
  };

  const duplicateQuestion = (index: number) => {
    const src = questions[index];
    const dup: CustomQuestionField = {
      ...src,
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: `${src.label} (Copy)`,
      options: src.options ? [...src.options] : undefined,
    };
    const copy = [...questions];
    copy.splice(index + 1, 0, dup);
    onChange(copy);
  };

  const removeQuestion = (index: number) => {
    onChange(questions.filter((_, i) => i !== index));
  };

  const testPreviewValidation = () => {
    const errs: Record<string, string> = {};
    for (const q of questions) {
      const val = (previewValues[q.id] || '').trim();
      if (q.required && !val) {
        errs[q.id] = 'This question is required.';
      } else if (q.type === 'LINK' && val && !/^https?:\/\//i.test(val)) {
        errs[q.id] = 'Enter a valid URL starting with http(s)://';
      }
    }
    setPreviewErrors(errs);
    setPreviewValidMsg(
      Object.keys(errs).length === 0
        ? 'All custom questions passed validation!'
        : null,
    );
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2 items-start">
      {/* LEFT: Google Forms Question Builder */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-primary" />
              Screening Form Builder ({questions.length} Questions)
            </h3>
            <p className="text-xs text-muted-foreground">
              Add Google Forms-style custom questions with options, scales, dropdowns, dates & links.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => onChange([...questions, createBlankQuestion()])}
          >
            <Plus className="h-3.5 w-3.5" />
            Add Question
          </Button>
        </div>

        {/* 1-Click Preset Templates */}
        <div className="flex flex-wrap gap-1.5">
          {QUICK_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => onChange([...questions, preset.build()])}
              className="rounded-full border border-border bg-muted/60 px-2.5 py-1 text-[11px] font-medium text-foreground hover:border-primary/50 hover:bg-primary/10 transition"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Question Cards */}
        <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
          {questions.map((q, index) => (
            <Card key={q.id} className="p-4 space-y-3 border-l-4 border-l-primary/70">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-muted-foreground">
                  Question #{index + 1}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => moveQuestion(index, -1)}
                    disabled={index === 0}
                    title="Move Up"
                    className="rounded p-1 text-muted-foreground hover:bg-muted disabled:opacity-30"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveQuestion(index, 1)}
                    disabled={index === questions.length - 1}
                    title="Move Down"
                    className="rounded p-1 text-muted-foreground hover:bg-muted disabled:opacity-30"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => duplicateQuestion(index)}
                    title="Duplicate Question"
                    className="rounded p-1 text-muted-foreground hover:bg-muted"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeQuestion(index)}
                    title="Delete Question"
                    className="rounded p-1 text-red-500 hover:bg-red-500/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="text-[11px] font-medium text-muted-foreground">Question Title *</label>
                  <Input
                    value={q.label}
                    onChange={(e) => updateQuestion(index, { label: e.target.value })}
                    placeholder="Ask candidate anything..."
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-muted-foreground">Answer Type</label>
                  <select
                    value={q.type}
                    onChange={(e) => {
                      const nextType = e.target.value as CustomQuestionType;
                      updateQuestion(index, {
                        type: nextType,
                        options:
                          needsOptions(nextType) && (!q.options || q.options.length === 0)
                            ? ['Option 1', 'Option 2']
                            : q.options,
                      });
                    }}
                    className="h-10 w-full rounded-lg border border-border bg-background px-2.5 text-xs"
                  >
                    {QUESTION_TYPE_LABELS.map((item) => (
                      <option key={item.type} value={item.type}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <Input
                  className="h-8 text-xs"
                  value={q.description || ''}
                  onChange={(e) => updateQuestion(index, { description: e.target.value })}
                  placeholder="Helper description / instructions (optional)"
                />
              </div>

              {needsOptions(q.type) && (
                <div className="space-y-2 rounded-lg bg-muted/40 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-muted-foreground">Choices</span>
                    {(q.type === 'MULTIPLE_CHOICE' || q.type === 'CHECKBOXES') && (
                      <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(q.allowOther)}
                          onChange={(e) => updateQuestion(index, { allowOther: e.target.checked })}
                        />
                        Allow &ldquo;Other&rdquo; input
                      </label>
                    )}
                  </div>

                  {(q.options || ['Option 1']).map((opt, optIdx) => (
                    <div key={optIdx} className="flex items-center gap-2">
                      <Input
                        className="h-8 text-xs"
                        value={opt}
                        onChange={(e) => {
                          const nextOpts = [...(q.options || [])];
                          nextOpts[optIdx] = e.target.value;
                          updateQuestion(index, { options: nextOpts });
                        }}
                      />
                      <button
                        type="button"
                        disabled={(q.options || []).length <= 1}
                        onClick={() => {
                          const nextOpts = (q.options || []).filter((_, i) => i !== optIdx);
                          updateQuestion(index, { options: nextOpts });
                        }}
                        className="rounded p-1 text-red-500 hover:bg-red-500/10 disabled:opacity-30"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      updateQuestion(index, {
                        options: [...(q.options || []), `Option ${(q.options || []).length + 1}`],
                      })
                    }
                  >
                    <Plus className="h-3 w-3" />
                    Add Option
                  </Button>
                </div>
              )}

              {q.type === 'LINEAR_SCALE' && (
                <div className="grid gap-2 sm:grid-cols-4 rounded-lg bg-muted/40 p-3">
                  <div>
                    <label className="text-[10px] text-muted-foreground">Min (0/1)</label>
                    <select
                      value={q.scaleMin ?? 1}
                      onChange={(e) => updateQuestion(index, { scaleMin: Number(e.target.value) })}
                      className="h-8 w-full rounded border border-border bg-background px-2 text-xs"
                    >
                      <option value={0}>0</option>
                      <option value={1}>1</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] text-muted-foreground">Max (2–10)</label>
                    <select
                      value={q.scaleMax ?? 5}
                      onChange={(e) => updateQuestion(index, { scaleMax: Number(e.target.value) })}
                      className="h-8 w-full rounded border border-border bg-background px-2 text-xs"
                    >
                      {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] text-muted-foreground">Min Label</label>
                    <Input
                      className="h-8 text-xs"
                      value={q.scaleMinLabel || ''}
                      onChange={(e) => updateQuestion(index, { scaleMinLabel: e.target.value })}
                      placeholder="Beginner"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-muted-foreground">Max Label</label>
                    <Input
                      className="h-8 text-xs"
                      value={q.scaleMaxLabel || ''}
                      onChange={(e) => updateQuestion(index, { scaleMaxLabel: e.target.value })}
                      placeholder="Expert"
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between pt-1 border-t border-border/60">
                <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={q.required}
                    onChange={(e) => updateQuestion(index, { required: e.target.checked })}
                    className="h-4 w-4 accent-primary"
                  />
                  Required question
                </label>
                <span className="text-[11px] text-muted-foreground">
                  {QUESTION_TYPE_LABELS.find((t) => t.type === q.type)?.label}
                </span>
              </div>
            </Card>
          ))}
        </div>
      </div>

      {/* RIGHT: Real-Time Interactive Google-Form Candidate Live Preview */}
      <div className="sticky top-0 space-y-3 rounded-2xl border border-primary/30 bg-muted/20 p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
            <Eye className="h-4 w-4" />
            Live Candidate Form Preview
          </div>
          <Badge tone="blue">Interactive</Badge>
        </div>

        <Card className="p-4 space-y-2 border-t-4 border-t-primary">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="green">
              {previewMeta.applicationMode === 'OUR_PLATFORM'
                ? 'Apply on ApplyPilot'
                : 'External Portal'}
            </Badge>
            <Badge tone="neutral">{previewMeta.workMode || 'Hybrid'}</Badge>
            <Badge tone="neutral">{previewMeta.employmentType || 'Internship'}</Badge>
          </div>
          <h4 className="text-lg font-bold">
            {previewMeta.title.trim() || 'Role Title Preview'}
          </h4>
          <p className="text-xs text-muted-foreground">
            {previewMeta.companyName.trim() || 'Your Startup'} · {previewMeta.location.trim() || 'Remote / Bengaluru'} ·{' '}
            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
              ₹{Number(previewMeta.salaryMin || 20000).toLocaleString('en-IN')}
              {previewMeta.salaryMax
                ? `–₹${Number(previewMeta.salaryMax).toLocaleString('en-IN')}`
                : '+'} / mo
            </span>
          </p>
          {previewMeta.description.trim() && (
            <p className="text-xs text-muted-foreground line-clamp-3">
              {previewMeta.description}
            </p>
          )}
        </Card>

        <div className="max-h-[420px] overflow-y-auto pr-1">
          <CustomQuestionFormRenderer
            questions={questions}
            values={previewValues}
            onChange={(qId, val) => {
              setPreviewValues((prev) => ({ ...prev, [qId]: val }));
              setPreviewValidMsg(null);
            }}
            errors={previewErrors}
          />
        </div>

        {questions.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
            <Button type="button" size="sm" variant="outline" onClick={testPreviewValidation}>
              <CheckCircle2 className="h-3.5 w-3.5" />
              Test Form Validation
            </Button>
            {previewValidMsg && (
              <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                {previewValidMsg}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
