import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  Plus,
  Trash2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CheckCircle2,
  Circle,
  CheckSquare,
  Square,
  SlidersHorizontal,
  Copy,
  FileUp,
  ShieldCheck,
} from 'lucide-react';
import SimpleRichTextEditor from '@/components/SimpleRichTextEditor';
import { ASSESSMENT_QUESTION_TYPES } from '@/lib/lmsApi';

function makeLocalId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createDefaultQuestion(questionType = 'multiple_choice') {
  if (questionType === 'multiple_choice') {
    const opt1 = makeLocalId('opt');
    const opt2 = makeLocalId('opt');
    return {
      id: makeLocalId('q'),
      question_type: 'multiple_choice',
      prompt: '',
      options: [
        { id: opt1, label: 'Option 1' },
        { id: opt2, label: 'Option 2' },
      ],
      correct_answer: opt1,
      points: 1,
      explanation: '',
      is_required: true,
    };
  }
  if (questionType === 'multi_select') {
    const opt1 = makeLocalId('opt');
    const opt2 = makeLocalId('opt');
    return {
      id: makeLocalId('q'),
      question_type: 'multi_select',
      prompt: '',
      options: [
        { id: opt1, label: 'Option 1' },
        { id: opt2, label: 'Option 2' },
      ],
      correct_answer: [opt1],
      points: 1,
      explanation: '',
      is_required: true,
    };
  }
  if (questionType === 'true_false') {
    return {
      id: makeLocalId('q'),
      question_type: 'true_false',
      prompt: '',
      options: [
        { id: 'true', label: 'True' },
        { id: 'false', label: 'False' },
      ],
      correct_answer: true,
      points: 1,
      explanation: '',
      is_required: true,
    };
  }
  if (questionType === 'file_upload') {
    return {
      id: makeLocalId('q'),
      question_type: 'file_upload',
      prompt: '',
      options: {
        accepted_file_types: ['.pdf', '.docx'],
        max_files: 3,
        instructions: '',
      },
      correct_answer: null,
      points: 10,
      explanation: '',
      is_required: true,
    };
  }
  // short_text or long_text
  return {
    id: makeLocalId('q'),
    question_type: questionType,
    prompt: '',
    options: [],
    correct_answer: null,
    points: questionType === 'long_text' ? 5 : 2,
    explanation: '',
    is_required: true,
  };
}

export function createDefaultAssessment(blockType = 'quiz') {
  const isAssignment = blockType === 'assignment';
  return {
    id: makeLocalId('assess'),
    title: isAssignment ? 'Lesson Assignment' : 'Knowledge Check',
    description: '',
    assessment_type: isAssignment ? 'assignment' : 'quiz',
    passing_score_percent: isAssignment ? 70 : 80,
    max_attempts: null,
    is_required: true,
    randomize_questions: false,
    show_correct_answers: true,
    settings: {
      instructions: '',
      allow_text_response: isAssignment,
      allow_file_upload: isAssignment,
      max_files: 5,
      accepted_file_types: [],
      max_score: 100,
    },
    questions: isAssignment ? [] : [createDefaultQuestion('multiple_choice')],
  };
}

function QuestionEditorCard({ question, index, total, onChange, onMove, onDuplicate, onDelete }) {
  const [showFeedback, setShowFeedback] = useState(Boolean(question.explanation));
  const typeMeta = ASSESSMENT_QUESTION_TYPES.find((t) => t.value === question.question_type);

  const handleTypeChange = (nextType) => {
    if (nextType === question.question_type) return;
    const fresh = createDefaultQuestion(nextType);
    onChange({
      ...fresh,
      id: question.id,
      prompt: question.prompt,
      explanation: question.explanation,
      is_required: question.is_required,
    });
  };

  const options = Array.isArray(question.options) ? question.options : [];

  const handleAddOption = () => {
    const nextOpt = { id: makeLocalId('opt'), label: `Option ${options.length + 1}` };
    onChange({ options: [...options, nextOpt] });
  };

  const handleUpdateOptionLabel = (optId, label) => {
    onChange({
      options: options.map((o) => (o.id === optId ? { ...o, label } : o)),
    });
  };

  const handleRemoveOption = (optId) => {
    if (options.length <= 2) return;
    const nextOpts = options.filter((o) => o.id !== optId);
    let nextCorrect = question.correct_answer;
    if (question.question_type === 'multiple_choice' && nextCorrect === optId) {
      nextCorrect = nextOpts[0]?.id || null;
    } else if (question.question_type === 'multi_select') {
      const filtered = (Array.isArray(nextCorrect) ? nextCorrect : []).filter((id) => id !== optId);
      nextCorrect = filtered.length > 0 ? filtered : [nextOpts[0]?.id].filter(Boolean);
    }
    onChange({ options: nextOpts, correct_answer: nextCorrect });
  };

  const toggleMultiSelectCorrect = (optId) => {
    const current = Array.isArray(question.correct_answer) ? question.correct_answer : [];
    const exists = current.includes(optId);
    const next = exists ? current.filter((id) => id !== optId) : [...current, optId];
    onChange({ correct_answer: next });
  };

  const fileConfig =
    question.question_type === 'file_upload' && question.options && !Array.isArray(question.options)
      ? question.options
      : { accepted_file_types: [], max_files: 3, instructions: '' };

  return (
    <div
      className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 space-y-3"
      data-testid={`assessment-question-${index}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <Badge variant="outline" className="text-[11px] bg-white">
            Q{index + 1}
          </Badge>
          <Select value={question.question_type} onValueChange={handleTypeChange}>
            <SelectTrigger className="h-7 text-xs w-48 bg-white" data-testid={`select-question-type-${index}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ASSESSMENT_QUESTION_TYPES.map((qt) => (
                <SelectItem key={qt.value} value={qt.value}>
                  {qt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Badge
            variant="outline"
            className={`text-[10px] ${
              typeMeta?.autoMarked
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}
          >
            {typeMeta?.autoMarked ? 'Auto-marked' : 'Manual marking'}
          </Badge>
        </div>

        <div className="flex items-center gap-1">
          <div className="flex items-center gap-1 mr-1">
            <Label className="text-[11px] text-slate-500">Pts</Label>
            <Input
              type="number"
              min={0}
              max={1000}
              step="0.5"
              value={question.points ?? 1}
              onChange={(e) => onChange({ points: Math.max(0, Number(e.target.value) || 0) })}
              className="h-7 w-16 text-xs bg-white"
              data-testid={`input-question-points-${index}`}
            />
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            disabled={index === 0}
            onClick={() => onMove(-1)}
            title="Move question up"
          >
            <ChevronUp className="w-3.5 h-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            disabled={index === total - 1}
            onClick={() => onMove(1)}
            title="Move question down"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={onDuplicate}
            title="Duplicate question"
          >
            <Copy className="w-3.5 h-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-slate-400 hover:text-red-600"
            onClick={onDelete}
            title="Delete question"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      <Textarea
        rows={2}
        value={question.prompt || ''}
        onChange={(e) => onChange({ prompt: e.target.value })}
        placeholder="Enter the question or prompt…"
        className="text-xs bg-white"
        data-testid={`input-question-prompt-${index}`}
      />

      {(question.question_type === 'multiple_choice' || question.question_type === 'multi_select') && (
        <div className="space-y-1.5">
          <p className="text-[11px] text-slate-500">
            {question.question_type === 'multiple_choice'
              ? 'Select the single correct answer:'
              : 'Select all correct answers:'}
          </p>
          {options.map((opt, optIdx) => {
            const isCorrect =
              question.question_type === 'multiple_choice'
                ? question.correct_answer === opt.id
                : Array.isArray(question.correct_answer) && question.correct_answer.includes(opt.id);
            return (
              <div key={opt.id} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    question.question_type === 'multiple_choice'
                      ? onChange({ correct_answer: opt.id })
                      : toggleMultiSelectCorrect(opt.id)
                  }
                  className={`shrink-0 transition-colors ${
                    isCorrect ? 'text-emerald-600' : 'text-slate-400 hover:text-slate-600'
                  }`}
                  title={isCorrect ? 'Marked as correct' : 'Mark as correct'}
                  data-testid={`toggle-correct-${index}-${optIdx}`}
                >
                  {question.question_type === 'multiple_choice' ? (
                    isCorrect ? <CheckCircle2 className="w-4 h-4" /> : <Circle className="w-4 h-4" />
                  ) : isCorrect ? (
                    <CheckSquare className="w-4 h-4" />
                  ) : (
                    <Square className="w-4 h-4" />
                  )}
                </button>
                <Input
                  value={opt.label}
                  onChange={(e) => handleUpdateOptionLabel(opt.id, e.target.value)}
                  placeholder={`Option ${optIdx + 1}`}
                  className="h-7 text-xs bg-white flex-1"
                  data-testid={`input-option-${index}-${optIdx}`}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-slate-400 hover:text-red-600"
                  disabled={options.length <= 2}
                  onClick={() => handleRemoveOption(opt.id)}
                  aria-label="Remove option"
                >
                  <Trash2 className="w-3 h-3" />
                </Button>
              </div>
            );
          })}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 text-xs mt-1"
            onClick={handleAddOption}
          >
            <Plus className="w-3 h-3 mr-1" />
            Add Option
          </Button>
        </div>
      )}

      {question.question_type === 'true_false' && (
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-600">Correct answer:</span>
          <Button
            type="button"
            size="sm"
            variant={question.correct_answer === true ? 'default' : 'outline'}
            className="h-7 text-xs"
            onClick={() => onChange({ correct_answer: true })}
          >
            True
          </Button>
          <Button
            type="button"
            size="sm"
            variant={question.correct_answer === false ? 'default' : 'outline'}
            className="h-7 text-xs"
            onClick={() => onChange({ correct_answer: false })}
          >
            False
          </Button>
        </div>
      )}

      {(question.question_type === 'short_text' || question.question_type === 'long_text') && (
        <div className="rounded border border-dashed bg-white px-3 py-2 text-[11px] text-slate-500">
          {question.question_type === 'short_text'
            ? 'Learner enters a brief written answer. Sent to the manual marking queue on submission.'
            : 'Learner enters an extended written response. Sent to the manual marking queue on submission.'}
        </div>
      )}

      {question.question_type === 'file_upload' && (
        <div className="rounded border bg-white p-2.5 space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-700">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            Protected private file upload (visible only to the learner and authorised markers)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-[11px] text-slate-600">Accepted file types (comma-separated)</Label>
              <Input
                value={(fileConfig.accepted_file_types || []).join(', ')}
                onChange={(e) =>
                  onChange({
                    options: {
                      ...fileConfig,
                      accepted_file_types: e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    },
                  })
                }
                placeholder=".pdf, .docx, .png"
                className="h-7 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] text-slate-600">Max files</Label>
              <Input
                type="number"
                min={1}
                max={20}
                value={fileConfig.max_files ?? 3}
                onChange={(e) =>
                  onChange({
                    options: {
                      ...fileConfig,
                      max_files: Math.min(20, Math.max(1, parseInt(e.target.value, 10) || 1)),
                    },
                  })
                }
                className="h-7 text-xs w-24"
              />
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
        <button
          type="button"
          onClick={() => setShowFeedback((v) => !v)}
          className="text-[11px] text-primary hover:underline flex items-center gap-1"
        >
          {showFeedback ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          {showFeedback ? 'Hide answer feedback' : 'Add answer feedback / explanation (optional)'}
        </button>

        <div className="flex items-center gap-1.5 text-[11px] text-slate-600">
          <span>Required</span>
          <Switch
            checked={question.is_required !== false}
            onCheckedChange={(checked) => onChange({ is_required: checked })}
          />
        </div>
      </div>

      {showFeedback && (
        <Textarea
          rows={2}
          value={question.explanation || ''}
          onChange={(e) => onChange({ explanation: e.target.value })}
          placeholder="Optional feedback shown to learners after submission (when answer feedback is enabled)…"
          className="text-xs bg-white"
        />
      )}
    </div>
  );
}

/**
 * Inline Quiz / Assessment and Assignment authoring component rendered directly
 * inside a lesson block card in the Course Editor Content tab.
 */
export default function AssessmentBlockEditor({ block, onChange }) {
  const isAssignment = block.block_type === 'assignment';
  const assessment = block.assessment || createDefaultAssessment(block.block_type);
  const settings = assessment.settings || {};
  const questions = Array.isArray(assessment.questions) ? assessment.questions : [];
  const [settingsOpen, setSettingsOpen] = useState(false);

  const updateAssessment = (patch) => {
    const next = { ...assessment, ...patch };
    onChange({
      title: patch.title !== undefined ? patch.title : block.title || next.title,
      assessment: next,
    });
  };

  const updateSettings = (settingsPatch) => {
    updateAssessment({
      settings: { ...settings, ...settingsPatch },
    });
  };

  const handleAddQuestion = (questionType = 'multiple_choice') => {
    updateAssessment({
      questions: [...questions, createDefaultQuestion(questionType)],
    });
  };

  const handleUpdateQuestion = (idx, patch) => {
    const next = questions.map((q, i) => (i === idx ? { ...q, ...patch } : q));
    updateAssessment({ questions: next });
  };

  const handleMoveQuestion = (idx, delta) => {
    const target = idx + delta;
    if (target < 0 || target >= questions.length) return;
    const copy = [...questions];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    updateAssessment({ questions: copy });
  };

  const handleDuplicateQuestion = (idx) => {
    const src = questions[idx];
    const copy = {
      ...src,
      id: makeLocalId('q'),
      options: Array.isArray(src.options) ? src.options.map((o) => ({ ...o })) : src.options,
      correct_answer: Array.isArray(src.correct_answer) ? [...src.correct_answer] : src.correct_answer,
    };
    const next = [...questions];
    next.splice(idx + 1, 0, copy);
    updateAssessment({ questions: next });
  };

  const handleDeleteQuestion = (idx) => {
    updateAssessment({ questions: questions.filter((_, i) => i !== idx) });
  };

  const totalPoints =
    questions.length > 0
      ? questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0)
      : isAssignment
        ? Number(settings.max_score ?? 100)
        : 0;

  const hasManualItems =
    isAssignment ||
    questions.some((q) => ['short_text', 'long_text', 'file_upload'].includes(q.question_type));

  return (
    <div className="space-y-4" data-testid={`assessment-block-editor-${block.block_type}`}>
      {/* Header summary strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-slate-50 border px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="bg-white">
            {isAssignment ? 'Assignment' : `${questions.length} ${questions.length === 1 ? 'question' : 'questions'}`}
          </Badge>
          <Badge variant="outline" className="bg-white">
            {totalPoints} {totalPoints === 1 ? 'pt' : 'pts'}
          </Badge>
          {assessment.passing_score_percent != null && (
            <Badge variant="outline" className="bg-white">
              Pass: {assessment.passing_score_percent}%
            </Badge>
          )}
          <Badge variant="outline" className="bg-white">
            {assessment.max_attempts ? `Max ${assessment.max_attempts} attempts` : 'Unlimited attempts'}
          </Badge>
          {assessment.is_required !== false && (
            <Badge variant="outline" className="bg-blue-50 text-blue-700 border-blue-200">
              Mandatory
            </Badge>
          )}
          {hasManualItems && (
            <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-200">
              Includes manual marking
            </Badge>
          )}
        </div>
      </div>

      {/* Title & Description / Assignment Instructions */}
      <div className="space-y-3">
        <div className="space-y-1">
          <Label className="text-xs font-medium">
            {isAssignment ? 'Assignment Title' : 'Quiz / Assessment Title'}
          </Label>
          <Input
            value={assessment.title || ''}
            onChange={(e) => updateAssessment({ title: e.target.value })}
            placeholder={isAssignment ? 'e.g. Case Study Reflection' : 'e.g. Module 1 Knowledge Check'}
            className="h-8 text-xs"
            data-testid="input-assessment-title"
          />
        </div>

        {isAssignment ? (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs font-medium">Assignment Brief &amp; Submission Instructions</Label>
              <SimpleRichTextEditor
                content={settings.instructions || assessment.description || ''}
                onChange={(html) => {
                  updateAssessment({
                    description: html,
                    settings: { ...settings, instructions: html },
                  });
                }}
                placeholder="Explain what learners need to submit, expected format, and marking criteria…"
              />
            </div>

            <div className="rounded-lg border bg-slate-50/70 p-3 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <div>
                  <p className="font-medium text-slate-800">Allow written response</p>
                  <p className="text-[11px] text-slate-500">Learners can type their submission directly online</p>
                </div>
                <Switch
                  checked={settings.allow_text_response !== false}
                  onCheckedChange={(checked) => updateSettings({ allow_text_response: checked })}
                />
              </div>

              <div className="flex items-center justify-between text-xs border-t pt-2.5">
                <div>
                  <p className="font-medium text-slate-800 flex items-center gap-1.5">
                    <FileUp className="w-3.5 h-3.5 text-primary" />
                    Allow protected file uploads
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Stored in private workspace storage; accessible only to the learner and authorised markers
                  </p>
                </div>
                <Switch
                  checked={settings.allow_file_upload !== false}
                  onCheckedChange={(checked) => updateSettings({ allow_file_upload: checked })}
                />
              </div>

              {settings.allow_file_upload !== false && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                  <div className="space-y-1">
                    <Label className="text-[11px] text-slate-600">Accepted file types</Label>
                    <Input
                      value={(settings.accepted_file_types || []).join(', ')}
                      onChange={(e) =>
                        updateSettings({
                          accepted_file_types: e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      placeholder=".pdf, .docx, .xlsx"
                      className="h-7 text-xs bg-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] text-slate-600">Max files</Label>
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      value={settings.max_files ?? 5}
                      onChange={(e) =>
                        updateSettings({
                          max_files: Math.min(20, Math.max(1, parseInt(e.target.value, 10) || 1)),
                        })
                      }
                      className="h-7 text-xs bg-white"
                    />
                  </div>
                  {questions.length === 0 && (
                    <div className="space-y-1">
                      <Label className="text-[11px] text-slate-600">Max score (pts)</Label>
                      <Input
                        type="number"
                        min={0}
                        max={10000}
                        value={settings.max_score ?? 100}
                        onChange={(e) =>
                          updateSettings({ max_score: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="h-7 text-xs bg-white"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-1">
            <Label className="text-xs font-medium">Introduction / Instructions (optional)</Label>
            <Textarea
              rows={2}
              value={assessment.description || ''}
              onChange={(e) => updateAssessment({ description: e.target.value })}
              placeholder="Brief instructions shown before the learner starts the quiz…"
              className="text-xs"
            />
          </div>
        )}
      </div>

      {/* Inline Questions Builder */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <Label className="text-xs font-semibold text-slate-800">
            {isAssignment ? 'Structured Prompts / Questions (Optional)' : 'Questions'}
          </Label>
          <div className="flex flex-wrap items-center gap-1.5">
            {!isAssignment && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => handleAddQuestion('multiple_choice')}
                  data-testid="button-add-question-mcq"
                >
                  <Plus className="w-3 h-3 mr-1" />
                  Single Choice
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => handleAddQuestion('multi_select')}
                  data-testid="button-add-question-multi"
                >
                  <Plus className="w-3 h-3 mr-1" />
                  Multi-Select
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => handleAddQuestion('true_false')}
                  data-testid="button-add-question-tf"
                >
                  <Plus className="w-3 h-3 mr-1" />
                  True / False
                </Button>
              </>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => handleAddQuestion('long_text')}
              data-testid="button-add-question-written"
            >
              <Plus className="w-3 h-3 mr-1" />
              Written Answer
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => handleAddQuestion('file_upload')}
              data-testid="button-add-question-file"
            >
              <Plus className="w-3 h-3 mr-1" />
              File Upload
            </Button>
          </div>
        </div>

        {questions.length === 0 ? (
          <div className="rounded-lg border border-dashed p-5 text-center text-xs text-slate-500">
            {isAssignment
              ? 'Learners will submit using the written response and/or protected file upload above. Add structured prompts here only if you want per-item marking.'
              : 'No questions added yet. Add a single-choice, multiple-choice, true/false, written, or file-upload question above.'}
          </div>
        ) : (
          <div className="space-y-2.5">
            {questions.map((q, idx) => (
              <QuestionEditorCard
                key={q.id}
                question={q}
                index={idx}
                total={questions.length}
                onChange={(patch) => handleUpdateQuestion(idx, patch)}
                onMove={(delta) => handleMoveQuestion(idx, delta)}
                onDuplicate={() => handleDuplicateQuestion(idx)}
                onDelete={() => handleDeleteQuestion(idx)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Progressive Disclosure: Assessment Settings */}
      <Collapsible open={settingsOpen} onOpenChange={setSettingsOpen}>
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full justify-between border bg-slate-50/70 hover:bg-slate-100 h-8 text-xs font-medium text-slate-700"
            data-testid="button-toggle-assessment-settings"
          >
            <span className="flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
              Assessment Settings (Pass %, Attempts, Randomisation, Feedback)
            </span>
            {settingsOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-3">
          <div className="rounded-lg border bg-slate-50/50 p-3.5 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Pass Percentage (%)</Label>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={assessment.passing_score_percent ?? ''}
                  onChange={(e) =>
                    updateAssessment({
                      passing_score_percent:
                        e.target.value === ''
                          ? null
                          : Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                    })
                  }
                  placeholder="e.g. 70 (leave blank for no threshold)"
                  className="h-8 text-xs bg-white"
                  data-testid="input-assessment-pass-percent"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Maximum Attempts</Label>
                <Input
                  type="number"
                  min={1}
                  max={1000}
                  value={assessment.max_attempts ?? ''}
                  onChange={(e) =>
                    updateAssessment({
                      max_attempts:
                        e.target.value === ''
                          ? null
                          : Math.max(1, parseInt(e.target.value, 10) || 1),
                    })
                  }
                  placeholder="Unlimited"
                  className="h-8 text-xs bg-white"
                  data-testid="input-assessment-max-attempts"
                />
              </div>
            </div>

            <div className="space-y-2.5 pt-1 border-t">
              <div className="flex items-center justify-between text-xs">
                <div>
                  <p className="font-medium text-slate-800">Mandatory pass required</p>
                  <p className="text-[11px] text-slate-500">
                    Learners must pass this {isAssignment ? 'assignment' : 'assessment'} to satisfy lesson/course requirements
                  </p>
                </div>
                <Switch
                  checked={assessment.is_required !== false}
                  onCheckedChange={(checked) => updateAssessment({ is_required: checked })}
                  data-testid="switch-assessment-required"
                />
              </div>

              {!isAssignment && (
                <div className="flex items-center justify-between text-xs">
                  <div>
                    <p className="font-medium text-slate-800">Randomise question order</p>
                    <p className="text-[11px] text-slate-500">
                      Present questions in a shuffled order on each learner attempt
                    </p>
                  </div>
                  <Switch
                    checked={Boolean(assessment.randomize_questions)}
                    onCheckedChange={(checked) => updateAssessment({ randomize_questions: checked })}
                    data-testid="switch-assessment-randomize"
                  />
                </div>
              )}

              <div className="flex items-center justify-between text-xs">
                <div>
                  <p className="font-medium text-slate-800">Show answer feedback after submission</p>
                  <p className="text-[11px] text-slate-500">
                    Reveal correct answers and explanations once an attempt is graded
                  </p>
                </div>
                <Switch
                  checked={assessment.show_correct_answers !== false}
                  onCheckedChange={(checked) => updateAssessment({ show_correct_answers: checked })}
                  data-testid="switch-assessment-show-feedback"
                />
              </div>
            </div>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
