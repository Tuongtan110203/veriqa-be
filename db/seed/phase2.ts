/**
 * Phase 2 sample data — requirements with AI analysis results, traceability to phase-1 cases, one AI generation.
 * Mirrors D:\Veriqa-FE\lib\mock-data.ts so the Requirements and Test Generator screens look real without an API key.
 * `cases` reference phase-1 cases by number; criteria codes are AC1…ACn in order.
 */
export type SeedRequirement = {
  project: string;
  title: string;
  module: string | null;
  format: 'pdf' | 'docx' | 'txt' | 'md';
  fileName: string;
  sizeBytes: number;
  uploadedBy: string;
  status: 'pending' | 'analyzed' | 'failed';
  summary: string | null;
  criteria: string[];
  risks: string[];
  error?: string;
  text: string;
  /** test case number → criteria codes it covers */
  links: Record<number, string[]>;
  /** USD of the (simulated) analysis job */
  analysisCost?: number;
  generation?: SeedGeneration;
};

export type SeedGeneration = {
  cost: number;
  scenarios: {
    title: string;
    description: string;
    kind: 'positive' | 'negative' | 'boundary' | 'security';
    criteria: string[];
    cases: {
      title: string;
      priority: 'critical' | 'high' | 'medium' | 'low';
      type: 'functional' | 'e2e' | 'ui' | 'security' | 'api';
      confidence: number;
      criteria: string[];
      preconditions: string;
      steps: { action: string; data: string | null; expected: string }[];
      testData: string | null;
    }[];
  }[];
};

export const seedRequirements: SeedRequirement[] = [
  {
    project: 'VPW',
    title: 'QR payment at merchant',
    module: 'Payments',
    format: 'pdf',
    fileName: 'SRS_VinaPay_QR_Payment_v2.3.pdf',
    sizeBytes: 1_840_000,
    uploadedBy: 'linh',
    status: 'analyzed',
    summary:
      'Wallet users pay a merchant by scanning a static or dynamic VietQR code and confirming with their PIN. Payments of 10,000,000 VND or more need an OTP, insufficient balance is handled inline, and invalid QR payloads are rejected before any payment call.',
    criteria: [
      'Scanning a valid VietQR pre-fills the merchant name and account number.',
      'Payments of 10,000,000 VND or more require an SMS OTP after the PIN.',
      'When the balance is insufficient, an inline error with a Top up shortcut is shown.',
      'Invalid, expired or tampered QR payloads are rejected with error QR-403 and no payment request is sent.',
      'A successful payment shows an e-receipt with the transaction ID within 3 seconds.',
    ],
    risks: [
      'The document does not say whether the OTP threshold applies per payment or per day.',
      'Behaviour when the network drops after the PIN is confirmed is not described (double-charge risk).',
    ],
    text: `VinaPay — Software Requirements Specification: QR payment at merchant (v2.3)

1. Purpose
Allow wallet users to pay merchants by scanning a VietQR code.

2. Functional requirements
2.1 The user opens Scan QR from the home screen and scans a static or dynamic VietQR code.
2.2 The merchant name and account number are filled from the QR payload. Static codes let the user type the amount.
2.3 The user confirms with their 6-digit PIN. Payments of 10,000,000 VND or more also require an SMS OTP.
2.4 If the wallet balance is lower than the amount, show an inline error with a "Top up" shortcut.
2.5 Invalid, expired or tampered payloads are rejected with error QR-403; the payment API must not be called.
2.6 After a successful payment show an e-receipt with the transaction ID within 3 seconds.`,
    links: {
      1042: ['AC1', 'AC5'],
      1043: ['AC2'],
      1044: ['AC3'],
      1047: ['AC5'],
    },
    analysisCost: 0.072,
    generation: {
      cost: 0.214,
      scenarios: [
        {
          title: 'Invalid or tampered QR payload',
          description: 'Reject with QR-403 and never call the payment API.',
          kind: 'security',
          criteria: ['AC4'],
          cases: [
            {
              title: 'Reject QR with a broken CRC checksum',
              priority: 'critical',
              type: 'security',
              confidence: 0.93,
              criteria: ['AC4'],
              preconditions: 'Verified user with 2,000,000 VND balance.',
              steps: [
                {
                  action: 'Open Scan QR from home',
                  data: null,
                  expected: 'Camera viewfinder opens',
                },
                {
                  action: 'Scan a VietQR whose CRC field was edited',
                  data: '000201010211…6304FFFF',
                  expected: 'Error QR-403 "This QR code is not valid" is shown',
                },
                {
                  action: 'Check the payment API log',
                  data: null,
                  expected: 'No payment request was sent',
                },
              ],
              testData: 'Tampered payload with CRC 6304FFFF',
            },
            {
              title: 'Reject an expired dynamic QR',
              priority: 'high',
              type: 'functional',
              confidence: 0.81,
              criteria: ['AC4'],
              preconditions: 'Dynamic QR generated more than 15 minutes ago.',
              steps: [
                {
                  action: 'Scan the expired dynamic QR',
                  data: null,
                  expected: 'Error QR-403 with "This code has expired"',
                },
              ],
              testData: null,
            },
          ],
        },
        {
          title: 'OTP step-up at the threshold',
          description: 'Payments at and around 10,000,000 VND.',
          kind: 'boundary',
          criteria: ['AC2'],
          cases: [
            {
              title: 'Pay 9,999,999 VND without OTP',
              priority: 'high',
              type: 'functional',
              confidence: 0.9,
              criteria: ['AC2'],
              preconditions:
                'Balance 15,000,000 VND, static QR of Highlands Coffee.',
              steps: [
                {
                  action: 'Scan the static QR and enter the amount',
                  data: '9,999,999',
                  expected: 'PIN screen opens',
                },
                {
                  action: 'Enter the correct PIN',
                  data: '123456',
                  expected: 'Payment completes without an OTP step',
                },
              ],
              testData: null,
            },
          ],
        },
      ],
    },
  },
  {
    project: 'VPW',
    title: 'Biometric login and PIN lockout',
    module: 'Auth',
    format: 'docx',
    fileName: 'Auth_Biometric_PIN_Policy.docx',
    sizeBytes: 412_000,
    uploadedBy: 'bao',
    status: 'analyzed',
    summary:
      'Users can sign in with Face ID / fingerprint and fall back to their PIN. Five wrong PIN attempts lock the account for 30 minutes and send an email notice.',
    criteria: [
      'Biometric login falls back to the PIN screen after a failed or cancelled biometric prompt.',
      'Biometric login can be turned off in Security settings.',
      'Five consecutive wrong PIN attempts lock the account for 30 minutes and send an email notice.',
    ],
    risks: [
      'Unlock before 30 minutes (support or reset flow) is not described.',
    ],
    text: `Authentication policy — biometric login and PIN lockout
- Users may enable Face ID or fingerprint login in Security settings and can turn it off there.
- If the biometric prompt fails or is cancelled, the PIN screen is shown.
- After 5 consecutive wrong PIN attempts the account is locked for 30 minutes and the user receives an email.`,
    links: { 1060: ['AC1'], 1063: ['AC3'] },
    analysisCost: 0.041,
  },
  {
    project: 'VPW',
    title: 'Electricity bill payment (EVN)',
    module: null,
    format: 'md',
    fileName: 'evn-bill-pay-user-stories.md',
    sizeBytes: 18_400,
    uploadedBy: 'linh',
    status: 'pending',
    summary: null,
    criteria: [],
    risks: [],
    text: `# EVN bill payment — user stories
- As a user I can look up my electricity bill by customer code (PE…) and pay it from my wallet.
- As a user I can save a customer code for next month.
- Overdue bills show the late fee before I confirm.`,
    links: {},
  },
  {
    project: 'SNC',
    title: 'Voucher stacking rules at checkout',
    module: 'Checkout',
    format: 'pdf',
    fileName: 'PRD_Checkout_Vouchers_v1.1.pdf',
    sizeBytes: 960_000,
    uploadedBy: 'linh',
    status: 'analyzed',
    summary:
      'Shoppers can combine one platform voucher with one shop voucher per order. A second platform voucher is rejected, the order total can never drop below 1,000 VND, and expired vouchers explain why they can’t be used.',
    criteria: [
      'One platform voucher and one shop voucher can be applied to the same order.',
      'Applying a second platform voucher is rejected with a clear message.',
      'The order total never goes below 1,000 VND after discounts.',
      'An expired voucher shows its expiry date and why it cannot be applied.',
    ],
    risks: [
      'Rounding rules for percentage vouchers on VND amounts are not specified.',
    ],
    text: `Checkout vouchers PRD v1.1
- A shopper may apply one platform voucher and one shop voucher to an order.
- Only one platform voucher per order; a second one is rejected.
- Discounts cannot reduce the payable amount below 1,000 VND.
- Expired vouchers stay visible with their expiry date and a reason.`,
    links: { 2210: ['AC1'], 2211: ['AC2'], 2215: ['AC3'], 2218: ['AC4'] },
    analysisCost: 0.058,
  },
  {
    project: 'SNC',
    title: 'Credit card installments',
    module: 'Payments',
    format: 'pdf',
    fileName: 'Installments_Scan_2025.pdf',
    sizeBytes: 6_200_000,
    uploadedBy: 'bao',
    status: 'failed',
    summary: null,
    criteria: [],
    risks: [],
    error:
      'The AI reply was cut off because it was too long. Try a shorter document or ask for fewer test cases.',
    text: 'Credit card installment plans 0% for 3, 6 and 12 months on orders from 3,000,000 VND. Supported banks: VCB, TCB, ACB. …',
    links: {},
  },
  {
    project: 'FOT',
    title: 'Proof of delivery and offline sync',
    module: 'Sync',
    format: 'txt',
    fileName: 'pod-offline-requirements.txt',
    sizeBytes: 6_100,
    uploadedBy: 'linh',
    status: 'analyzed',
    summary:
      'Drivers capture proof of delivery (photo and, for COD, an e-signature). Captures made offline are queued and synced automatically when the connection returns.',
    criteria: [
      'A driver captures at least one photo before marking a stop delivered.',
      'Recipient e-signature is mandatory for COD orders.',
      'Offline captures sync automatically within 60 seconds of reconnecting.',
    ],
    risks: [
      'No acceptance criterion covers photo quality or size limits.',
      'Conflict handling when the same stop was edited on two devices is undefined.',
    ],
    text: `Proof of delivery
1. Before marking a stop as delivered the driver must take at least one photo.
2. COD orders also need the recipient's e-signature.
3. When offline, captures are stored on the device and synced automatically within 60 seconds after reconnecting.`,
    links: { 4019: ['AC3'] },
    analysisCost: 0.034,
  },
];
