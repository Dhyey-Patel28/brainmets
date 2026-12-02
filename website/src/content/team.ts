/** Project authors in the order used in the progress report. */
export interface TeamMember {
  name: string;
  /** e.g. "Project author" */
  role: string;
  /** GitHub user name; the profile address is derived by githubUrl() */
  github: string;
}

export const githubUrl = (member: Pick<TeamMember, 'github'>) => `https://github.com/${member.github}`;

export const PROJECT: { course?: string; institution?: string; term?: string; instructor?: string } = {
  institution: 'Eastern Michigan University',
};

export const TEAM: TeamMember[] = [
  { name: 'Isaac Mullison', role: 'Project author', github: 'im117' },
  { name: 'Dhyey Patel', role: 'Project author', github: 'Dhyey-Patel28' },
  { name: 'Nadin Agour', role: 'Project author', github: 'nagour' },
];

/** One shared description of the project instead of individual biographies. */
export const PROJECT_DESCRIPTION =
  'BrainMets is a graduate computer vision group project exploring multimodal MRI, neural network segmentation, experimental evaluation and interactive scientific visualization.';

/** Thanks to people and organisations (compute, data access, feedback). Each entry is shown as a plain sentence. */
export const ACKNOWLEDGMENTS: string[] = [];

export const AI_ASSISTANCE = 'AI assistance was used for website implementation, performance optimization, code readability edits, documentation and release verification. The reported results come from the archived experiments.';
