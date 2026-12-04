import { CalendarCheck, Lightbulb, ListChecks, Zap } from 'lucide-react';

export const SUGGESTIONS = [
  { icon: ListChecks, label: 'Quiz me', hint: '5–10 questions with answers', prompt: 'Quiz me on my notes with 5-10 multiple choice questions.' },
  { icon: Zap, label: 'Quick revision', hint: 'Key ideas on one page', prompt: 'Give me a quick revision sheet of the key concepts in my notes.' },
  { icon: CalendarCheck, label: 'Study plan', hint: 'A day-by-day schedule', prompt: 'Create a study plan for the topics in my notes.' },
  { icon: Lightbulb, label: 'Explain a concept', hint: 'Detailed, ELI5 and exam-ready', prompt: 'Explain ', prefill: true },
];
