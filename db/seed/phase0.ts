/**
 * Phase-0 sample data — same people, workspaces and projects as the FE prototype
 * (D:\Veriqa-FE\lib\mock-data.ts). Every seeded user can sign in with SEED_PASSWORD.
 */
export const SEED_PASSWORD = process.env.SEED_PASSWORD ?? 'Veriqa@2026';

export const seedUsers = [
  {
    key: 'linh',
    name: 'Linh Nguyen',
    email: 'linh.nguyen@auroralabs.io',
    color: '#8b7cf6',
    title: 'QA Lead',
  },
  {
    key: 'bao',
    name: 'Bao Tran',
    email: 'bao.tran@auroralabs.io',
    color: '#3987e5',
    title: 'Automation Engineer',
  },
  {
    key: 'ha',
    name: 'Ha Le',
    email: 'ha.le@auroralabs.io',
    color: '#199e70',
    title: 'Manual QA',
  },
  {
    key: 'duc',
    name: 'Duc Pham',
    email: 'duc.pham@auroralabs.io',
    color: '#d95926',
    title: 'SDET',
  },
  {
    key: 'sarah',
    name: 'Sarah Chen',
    email: 'sarah.chen@auroralabs.io',
    color: '#d55181',
    title: 'Engineering Manager',
  },
  {
    key: 'david',
    name: 'David Miller',
    email: 'david.miller@auroralabs.io',
    color: '#c98500',
    title: 'Frontend Engineer',
  },
] as const;

export type UserKey = (typeof seedUsers)[number]['key'];
type Role = 'owner' | 'admin' | 'member' | 'viewer';

export const seedWorkspaces: {
  key: string;
  slug: string;
  name: string;
  plan: 'free' | 'team' | 'business';
  color: string;
  members: [UserKey, Role][];
}[] = [
  {
    key: 'aurora',
    slug: 'aurora-labs',
    name: 'Aurora Labs',
    plan: 'business',
    color: '#8b7cf6',
    members: [
      ['linh', 'owner'],
      ['sarah', 'admin'],
      ['bao', 'member'],
      ['ha', 'member'],
      ['duc', 'member'],
      ['david', 'viewer'],
    ],
  },
  {
    key: 'vinatech',
    slug: 'vinatech-qa-guild',
    name: 'VinaTech QA Guild',
    plan: 'team',
    color: '#3987e5',
    members: [
      ['bao', 'owner'],
      ['linh', 'admin'],
      ['duc', 'member'],
    ],
  },
  {
    key: 'personal',
    slug: 'personal',
    name: 'Personal',
    plan: 'free',
    color: '#199e70',
    members: [['linh', 'owner']],
  },
];

export const seedProjects: {
  workspace: string;
  key: string;
  name: string;
  description: string;
  defaultEnvironment: 'production' | 'staging' | 'uat' | 'development';
  owner: UserKey;
  stack: string[];
  color: string;
  starredBy: UserKey[];
}[] = [
  {
    workspace: 'aurora',
    key: 'VPW',
    name: 'VinaPay Wallet',
    description:
      'Consumer e-wallet: top-up, QR payments, bill pay and P2P transfers via NAPAS.',
    defaultEnvironment: 'production',
    owner: 'linh',
    stack: ['React', 'Node.js', 'Playwright'],
    color: '#3987e5',
    starredBy: ['linh'],
  },
  {
    workspace: 'aurora',
    key: 'SNC',
    name: 'ShopNow Checkout',
    description:
      'Multi-vendor marketplace checkout, vouchers, COD and installment payments.',
    defaultEnvironment: 'staging',
    owner: 'bao',
    stack: ['Next.js', 'Go', 'Playwright'],
    color: '#d95926',
    starredBy: ['linh', 'bao'],
  },
  {
    workspace: 'aurora',
    key: 'MCP',
    name: 'MediCare Patient Portal',
    description:
      'Appointment booking, e-prescriptions and lab results for a hospital network.',
    defaultEnvironment: 'uat',
    owner: 'ha',
    stack: ['Angular', '.NET', 'Playwright'],
    color: '#199e70',
    starredBy: [],
  },
  {
    workspace: 'aurora',
    key: 'FOT',
    name: 'FleetOps TMS',
    description:
      'Transport management: route planning, driver app sync, proof-of-delivery.',
    defaultEnvironment: 'development',
    owner: 'duc',
    stack: ['Vue', 'Java', 'Playwright'],
    color: '#c98500',
    starredBy: [],
  },
  {
    workspace: 'aurora',
    key: 'CBA',
    name: 'CoreBank Open API',
    description:
      'REST & webhook APIs for account info, payments initiation and KYC.',
    defaultEnvironment: 'staging',
    owner: 'bao',
    stack: ['Kotlin', 'OpenAPI', 'Playwright API'],
    color: '#d55181',
    starredBy: [],
  },
  {
    workspace: 'aurora',
    key: 'EDU',
    name: 'EduSpark LMS',
    description:
      'Learning platform with live classes, quizzes and certificate issuing.',
    defaultEnvironment: 'development',
    owner: 'ha',
    stack: ['Next.js', 'Python', 'Playwright'],
    color: '#9085e9',
    starredBy: [],
  },
];
