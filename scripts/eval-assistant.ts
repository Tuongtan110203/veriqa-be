/**
 * Stage 4 — Automated RAG retrieval evaluation benchmark for Veriqa Assistant.
 * Measures Hit@1, Hit@3, MRR, and latency across curated EN + VI queries.
 *
 *   npm run assistant:eval
 *   npm run assistant:eval -- --strict
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as relations from '../src/db/relations';
import * as schema from '../src/db/schema';
import {
  AssistantRagService,
  getEmbeddingConfig,
} from '../src/modules/failure-analysis/services/assistant-rag.service';

try {
  process.loadEnvFile();
} catch {
  // no .env file: rely on the real environment
}

interface EvalCase {
  query: string;
  lang: 'en' | 'vi';
  expected: string[];
  label: string;
}

const EVAL_CASES: EvalCase[] = [
  {
    label: 'Import from external tool (VI→EN)',
    lang: 'vi',
    query: 'làm sao đưa test cũ từ tool quản lý test bên ngoài vào?',
    expected: ['guide:testomatImport'],
  },
  {
    label: 'Playwright spec conventions (VI)',
    lang: 'vi',
    query: 'quy ước viết file Playwright để kết quả nối về test case?',
    expected: ['docs:scripts:vi', 'docs:scripts:en'],
  },
  {
    label: 'Playwright spec conventions (EN)',
    lang: 'en',
    query: 'how many test cases max per generated Playwright spec file?',
    expected: ['docs:scripts:en', 'docs:scripts:vi'],
  },
  {
    label: 'Failure classification classes (VI)',
    lang: 'vi',
    query: 'AI phân loại lỗi gồm mấy loại?',
    expected: ['docs:failures:vi', 'docs:failures:en'],
  },
  {
    label: 'PR Impact coverage file (VI)',
    lang: 'vi',
    query:
      'làm sao để PR Impact biết chính xác mỗi test chạy qua file code nào?',
    expected: ['docs:ci:vi', 'docs:ci:en'],
  },
  {
    label: 'Separate code & test repos (EN)',
    lang: 'en',
    query:
      'my application code and playwright tests live in different repositories',
    expected: ['docs:ci:en', 'docs:ci:vi'],
  },
  {
    label: 'Restore deleted test case (VI)',
    lang: 'vi',
    query: 'làm sao khôi phục test case đã lỡ xóa nhầm?',
    expected: ['guide:archiveAndDelete'],
  },
  {
    label: 'Hide project from member (EN)',
    lang: 'en',
    query: 'how do I hide a project from a specific team member?',
    expected: ['rbac:roles'],
  },
  {
    label: 'Billing plans & AI turns (VI)',
    lang: 'vi',
    query:
      'gói Team và Business giá bao nhiêu và có bao nhiêu AI turns mỗi tháng?',
    expected: ['billing:plans'],
  },
  {
    label: 'Self-healing policy (EN)',
    lang: 'en',
    query:
      'how does self-healing locator repair broken selectors without auto-merging?',
    expected: ['guide:selfHealing', 'screens:automation'],
  },
  {
    label: 'Visual regression modes (VI)',
    lang: 'vi',
    query: 'so sánh ảnh giao diện visual regression hoạt động thế nào?',
    expected: ['guide:visualRegression', 'screens:automation'],
  },
  {
    label: 'AI Explorer guardrails (EN)',
    lang: 'en',
    query: 'is autonomous AI explorer safe with payment or delete buttons?',
    expected: ['guide:aiExplorer'],
  },
  {
    label: 'Writing good requirements (VI)',
    lang: 'vi',
    query: 'nên viết tài liệu requirement như thế nào để AI phân tích chuẩn?',
    expected: ['docs:requirements:vi', 'docs:requirements:en'],
  },
  {
    label: 'AI generation depth (EN)',
    lang: 'en',
    query: 'difference between smoke, standard, and deep test generation depth',
    expected: ['docs:generation:en', 'docs:generation:vi'],
  },
  {
    label: 'Quickstart flow (VI)',
    lang: 'vi',
    query: 'mới tạo workspace thì bắt đầu làm từ đâu?',
    expected: ['guide:quickstart', 'docs:quickstart:vi', 'docs:quickstart:en'],
  },
  {
    label: 'MCP OAuth setup (EN)',
    lang: 'en',
    query: 'how do admins connect Claude Code or Cursor via MCP?',
    expected: ['guide:mcpAndOAuth', 'overview:product'],
  },
  {
    label: 'Slack failed run alerts (VI)',
    lang: 'vi',
    query: 'bật thông báo khi test run fail qua Slack ở đâu?',
    expected: ['guide:notificationsAndSlack', 'screens:settings'],
  },
  {
    label: 'Turnstile & OTP auth (EN)',
    lang: 'en',
    query:
      'how does registration handle OTP verification and Cloudflare Turnstile?',
    expected: ['guide:securityAndAuth', 'overview:product'],
  },
];

async function main() {
  const strict = process.argv.includes('--strict');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');

  const { model } = getEmbeddingConfig();
  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool, { schema: { ...schema, ...relations } });
  const rag = new AssistantRagService(db);

  let hit1 = 0;
  let hit3 = 0;
  let mrrSum = 0;
  let totalMs = 0;
  const misses: {
    label: string;
    query: string;
    top: string;
    expected: string[];
  }[] = [];

  try {
    console.log(
      `\nRunning Assistant RAG Eval (${EVAL_CASES.length} queries, model: ${model})...\n`,
    );

    for (const c of EVAL_CASES) {
      const t0 = Date.now();
      const hits = await rag.search(c.query, 3);
      const ms = Date.now() - t0;
      totalMs += ms;

      const rankIdx = hits.findIndex((h) => c.expected.includes(h.source));
      const rank = rankIdx >= 0 ? rankIdx + 1 : 0;
      if (rank === 1) hit1++;
      if (rank > 0 && rank <= 3) hit3++;
      if (rank > 0) mrrSum += 1 / rank;

      const top = hits[0] ? `${hits[0].source} (${hits[0].score})` : 'none';
      const mark = rank === 1 ? 'HIT#1' : rank > 0 ? `HIT#${rank}` : 'MISS ';
      console.log(
        `  [${mark}] ${String(ms).padStart(4)}ms | ${c.label.padEnd(36)} | top: ${top}`,
      );
      if (rank === 0) {
        misses.push({
          label: c.label,
          query: c.query,
          top,
          expected: c.expected,
        });
      }
    }

    const n = EVAL_CASES.length;
    const hit1Pct = ((hit1 / n) * 100).toFixed(1);
    const hit3Pct = ((hit3 / n) * 100).toFixed(1);
    const mrr = (mrrSum / n).toFixed(3);
    const avgMs = Math.round(totalMs / n);

    console.log('\n--- Summary ---');
    console.log(`Hit@1      : ${hit1}/${n} (${hit1Pct}%)`);
    console.log(`Hit@3      : ${hit3}/${n} (${hit3Pct}%)`);
    console.log(`MRR        : ${mrr}`);
    console.log(`Avg Latency: ${avgMs}ms`);

    if (misses.length) {
      console.log('\nMisses:');
      for (const m of misses) {
        console.log(
          `  - ${m.label}: expected [${m.expected.join(', ')}], got ${m.top}`,
        );
      }
    }

    if (strict && hit3 / n < 0.85) {
      console.error(`\nSTRICT CHECK FAILED: Hit@3 ${hit3Pct}% < 85.0%`);
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
