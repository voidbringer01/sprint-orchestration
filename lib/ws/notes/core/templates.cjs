'use strict';
// Default lists and topic templates. Field ids are kept readable on purpose:
// they become the keys inside items.json ("values": { "title": ..., "status": ... }).

const COLORS = ['gray', 'blue', 'green', 'amber', 'red', 'violet', 'teal', 'pink', 'orange'];

const ICONS = ['check', 'search', 'help', 'code', 'folder', 'list', 'star', 'book', 'users', 'flag', 'inbox', 'bulb'];

const PRIORITY = {
  id: 'priority',
  name: 'Priority',
  type: 'select',
  showInList: true,
  options: [
    { id: 'high', label: 'High', color: 'red' },
    { id: 'medium', label: 'Medium', color: 'amber' },
    { id: 'low', label: 'Low', color: 'gray' },
  ],
};

const STATUS_WORK = {
  id: 'status',
  name: 'Status',
  type: 'status',
  showInList: true,
  options: [
    { id: 'open', label: 'Open', color: 'gray' },
    { id: 'doing', label: 'In progress', color: 'blue' },
    { id: 'done', label: 'Done', color: 'green', closed: true },
  ],
};

// A learning track always has these four fields; the store refuses to remove or retype them.
const LEARNING_CORE_FIELDS = [
  { id: 'title', name: 'Title', type: 'text', primary: true },
  { id: 'section', name: 'Section', type: 'select', options: [] },
  { id: 'notes', name: 'Notes', type: 'longtext', markdown: true },
  { id: 'links', name: 'Links & documents', type: 'files' },
];

function learningTemplate({ name, description, placeholder, title, sections, extra = [] }) {
  const [titleField, section, notes, links] = LEARNING_CORE_FIELDS;
  return {
    name,
    description,
    placeholder,
    kind: 'learning',
    fields: [
      { ...titleField, name: title },
      { ...section, options: sections.map((label) => ({ label, color: 'gray' })) },
      ...extra,
      notes,
      links,
    ],
  };
}

const TEMPLATES = {
  'qa-tracker': {
    name: 'Meeting Q&A tracker',
    description: 'Questions and action items raised in meetings: who asked, who is responsible, status, answers and documents.',
    placeholder: 'Add a topic or question…',
    fields: [
      { id: 'title', name: 'Topic', type: 'text', primary: true },
      { id: 'description', name: 'Description', type: 'longtext' },
      { id: 'meeting', name: 'Meeting', type: 'text', suggest: true, showInList: true },
      { id: 'date', name: 'Date', type: 'date', defaultToday: true, showInList: true },
      { id: 'askedBy', name: 'Asked by', type: 'person' },
      { id: 'responsible', name: 'Responsible', type: 'person', showInList: true },
      {
        id: 'status',
        name: 'Status',
        type: 'status',
        showInList: true,
        options: [
          { id: 'open', label: 'Open', color: 'gray' },
          { id: 'doing', label: 'In progress', color: 'blue' },
          { id: 'waiting', label: 'Waiting', color: 'amber' },
          { id: 'done', label: 'Done', color: 'green', closed: true },
        ],
      },
      { id: 'history', name: 'History / Answers', type: 'log' },
      { id: 'documents', name: 'Documents', type: 'files' },
    ],
  },
  tasks: {
    name: 'Task list',
    description: 'Things to do, with a due date, priority and notes.',
    placeholder: 'Add a task…',
    fields: [
      { id: 'title', name: 'Task', type: 'text', primary: true },
      STATUS_WORK,
      { id: 'due', name: 'Due', type: 'date', deadline: true, showInList: true },
      PRIORITY,
      { id: 'responsible', name: 'Responsible', type: 'person', showInList: true },
      { id: 'notes', name: 'Notes', type: 'longtext' },
    ],
  },
  notes: {
    name: 'Notes list',
    description: 'Simple entries with notes, links and documents.',
    placeholder: 'Add an entry…',
    fields: [
      { id: 'title', name: 'Title', type: 'text', primary: true },
      STATUS_WORK,
      { id: 'notes', name: 'Notes', type: 'longtext' },
      { id: 'links', name: 'Links & documents', type: 'files' },
    ],
  },
  blank: {
    name: 'Blank',
    description: 'Only a title. Add your own fields afterwards.',
    placeholder: '',
    fields: [{ id: 'title', name: 'Title', type: 'text', primary: true }],
  },
  'interview-questions': learningTemplate({
    name: 'Interview questions',
    description: 'Software engineering fundamentals as questions to answer from memory.',
    placeholder: 'Add a question…',
    title: 'Question',
    sections: ['OOP', 'Design principles', 'Design patterns', 'Concurrency', 'Databases', 'Networking', 'Operating systems', 'Testing'],
  }),
  'system-design': learningTemplate({
    name: 'System design',
    description: 'Core concepts, patterns, technologies and full design questions.',
    placeholder: 'Add a concept or question…',
    title: 'Topic',
    sections: ['Core concepts', 'Patterns', 'Technologies', 'Questions'],
  }),
  leetcode: learningTemplate({
    name: 'LeetCode',
    description: 'Problems grouped by pattern, with difficulty and a link to the problem.',
    placeholder: 'Add a problem…',
    title: 'Problem',
    sections: [
      'Arrays & hashing',
      'Two pointers',
      'Sliding window',
      'Stack',
      'Binary search',
      'Linked list',
      'Trees',
      'Heap',
      'Backtracking',
      'Graphs',
      'Dynamic programming',
      'Greedy',
      'Intervals',
    ],
    extra: [
      {
        id: 'difficulty',
        name: 'Difficulty',
        type: 'select',
        showInList: true,
        options: [
          { id: 'easy', label: 'Easy', color: 'green' },
          { id: 'medium', label: 'Medium', color: 'amber' },
          { id: 'hard', label: 'Hard', color: 'red' },
        ],
      },
      { id: 'url', name: 'URL', type: 'url' },
    ],
  }),
  'track-blank': learningTemplate({
    name: 'Blank track',
    description: 'One section and the core fields. Add sections and fields afterwards.',
    placeholder: 'Add an item…',
    title: 'Title',
    sections: ['General'],
  }),
};

const DEFAULT_COLLECTIONS = [
  {
    id: 'todo',
    name: 'To-Do',
    kind: 'list',
    icon: 'check',
    color: 'blue',
    placeholder: 'Add a task for today…',
    today: { mode: 'plan', field: 'planned' },
    view: { sort: 'manual', groupBy: 'planned' },
    fields: [
      { id: 'title', name: 'Task', type: 'text', primary: true },
      {
        id: 'status',
        name: 'Status',
        type: 'status',
        showInList: true,
        options: [
          { id: 'todo', label: 'To do', color: 'gray' },
          { id: 'doing', label: 'In progress', color: 'blue' },
          { id: 'done', label: 'Done', color: 'green', closed: true },
        ],
      },
      { id: 'planned', name: 'Planned for', type: 'date', defaultToday: true, deadline: true, showInList: true },
      PRIORITY,
      { id: 'notes', name: 'Notes', type: 'longtext' },
    ],
  },
  {
    id: 'research',
    name: 'Research',
    kind: 'list',
    icon: 'search',
    color: 'violet',
    placeholder: 'Add a topic to research…',
    fields: [
      { id: 'title', name: 'Topic', type: 'text', primary: true },
      {
        id: 'status',
        name: 'Status',
        type: 'status',
        showInList: true,
        options: [
          { id: 'open', label: 'To research', color: 'gray' },
          { id: 'doing', label: 'In progress', color: 'blue' },
          { id: 'done', label: 'Done', color: 'green', closed: true },
        ],
      },
      PRIORITY,
      { id: 'due', name: 'Due', type: 'date', deadline: true, showInList: true },
      { id: 'context', name: 'Why / context', type: 'longtext' },
      { id: 'findings', name: 'Findings', type: 'longtext' },
      { id: 'links', name: 'Links & documents', type: 'files' },
    ],
  },
  {
    id: 'questions-team',
    name: 'Questions for the team',
    kind: 'list',
    icon: 'help',
    color: 'amber',
    placeholder: 'Add a question for the team…',
    today: { mode: 'open' },
    fields: [
      { id: 'title', name: 'Question', type: 'text', primary: true },
      {
        id: 'status',
        name: 'Status',
        type: 'status',
        showInList: true,
        options: [
          { id: 'open', label: 'Open', color: 'gray' },
          { id: 'asked', label: 'Asked', color: 'amber' },
          { id: 'answered', label: 'Answered', color: 'green', closed: true },
        ],
      },
      { id: 'area', name: 'Related to', type: 'text', suggest: true, showInList: true },
      { id: 'context', name: 'Context', type: 'longtext' },
      { id: 'answer', name: 'Answer', type: 'longtext' },
    ],
  },
  {
    id: 'technical',
    name: 'Technical',
    kind: 'list',
    icon: 'code',
    color: 'teal',
    placeholder: 'Add a technical item…',
    fields: [
      { id: 'title', name: 'Title', type: 'text', primary: true },
      STATUS_WORK,
      { id: 'area', name: 'Area', type: 'text', suggest: true, showInList: true },
      { id: 'details', name: 'Details', type: 'longtext' },
      { id: 'links', name: 'Links & documents', type: 'files' },
    ],
  },
  {
    id: 'project-meetings',
    name: 'Project Meetings',
    kind: 'topic',
    icon: 'folder',
    color: 'green',
    template: 'qa-tracker',
  },
];

module.exports = { COLORS, ICONS, TEMPLATES, DEFAULT_COLLECTIONS, LEARNING_CORE_FIELDS };
