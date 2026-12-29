import { buildVeriqaKnowledge } from './assistant-knowledge';

export interface AssistantDocChunkInput {
  source: string;
  title: string;
  lang: 'en' | 'vi' | 'all';
  content: string;
}

type DocBlock =
  { h: string } | { p: string } | { list: string[] } | { code: string };

type DocArticle = {
  id: string;
  title: string;
  desc: string;
  cat: string;
  blocks: DocBlock[];
};

const reporterInstall = 'npm install -D @veriqa-digiex/playwright-reporter';
const reporterConfig = `// playwright.config.ts
export default defineConfig({
  use: { screenshot: 'on', trace: 'retain-on-failure' },
  reporter: [['list'], ['@veriqa-digiex/playwright-reporter']],
});`;
const reporterEnv = `VERIQA_API_URL=https://<your Veriqa API>
VERIQA_API_TOKEN=vq_live_...
VERIQA_PROJECT_ID=<project id>`;
const caseTag = `test('completes a transfer @PAY-12', async ({ page }) => { /* ... */ });`;
const coverageAttach = `await testInfo.attach('veriqa-coverage.json', {
  body: JSON.stringify(filesThisTestRanThrough), // ['src/payments/fee.ts', ...]
  contentType: 'application/json',
});`;

/**
 * Mirrors all EN & VI in-app guides from Veriqa-FE/lib/docs/articles.ts so
 * the backend stays self-contained when indexing on VPS.
 */
const EN_ARTICLES: DocArticle[] = [
  {
    id: 'quickstart',
    title: 'Quickstart: your first AI-generated suite',
    desc: 'From a requirement document to test cases you can run.',
    cat: 'Getting started',
    blocks: [
      { h: '1. Create a project' },
      {
        p: 'Projects -> Create project. Requirements, test cases, runs and bugs all belong to a project. Its key (for example PAY) prefixes every test case code.',
      },
      { h: '2. Upload a requirement' },
      {
        p: 'Requirements -> Upload document: PDF, DOCX, TXT or Markdown up to 20 MB. Scanned PDFs (pictures only) cannot be read. Choose to analyze it after upload to get acceptance criteria and risks.',
      },
      { h: '3. Generate test cases' },
      {
        p: 'AI Test Generator -> pick the analyzed requirement, the scenario kinds and the depth, then Generate. Nothing reaches Test Cases until you accept it.',
      },
      { h: '4. Review and run' },
      {
        list: [
          'Accept the cases you want; edit them in Test Cases like any other case.',
          'Test Executions -> New test run: pick cases or suites, an environment and, if you like, a tester.',
          'Mark each step; a failed test can be reported as a bug in one click.',
        ],
      },
    ],
  },
  {
    id: 'requirements',
    title: 'Writing requirements AI can analyze',
    desc: 'What makes acceptance criteria come out well.',
    cat: 'Requirements',
    blocks: [
      {
        p: 'The AI only knows what the document says. It does not know your product.',
      },
      {
        list: [
          'One rule per sentence: "A voucher applies once per order".',
          'Give the limits as numbers: minimum, maximum, lengths, time-outs.',
          'Say what happens when a rule is broken, including the message the user sees.',
          'Name the roles and what each may do.',
          'List the states of an object (order: new -> paid -> shipped) and which changes are not allowed.',
          'Write it as text. Rules that only exist in pictures or diagrams are not read.',
          'Split a very long document into one per feature: the answers are sharper and nothing is cut off.',
        ],
      },
      {
        p: 'After the analysis you can add a criterion yourself, or link existing test cases to a criterion, to fill the traceability matrix.',
      },
    ],
  },
  {
    id: 'generation',
    title: 'Tuning AI test generation',
    desc: 'Scenario kinds, depth and instructions.',
    cat: 'AI',
    blocks: [
      { h: 'Scenario kinds' },
      {
        p: 'Positive, negative, boundary values, equivalence partitions, decision tables, state transitions, error guessing and security. Pick only what the feature needs: fewer kinds give a shorter list to review.',
      },
      { h: 'Depth' },
      {
        p: 'Smoke covers the critical paths, Standard covers every criterion, Deep adds combinations and edge cases. The number is a ceiling, not a target.',
      },
      { h: 'Additional instructions' },
      {
        p: 'Say the language to write in, the data format ("VND with thousand separators"), test accounts to assume, or what to leave out.',
      },
      { h: 'Review' },
      {
        p: "Read every case before accepting it: the AI can invent a rule the document does not state. Generation uses the workspace's monthly AI budget, set by the server operator.",
      },
    ],
  },
  {
    id: 'scripts',
    title: 'Playwright script conventions',
    desc: 'How scripts are generated and reach your repository.',
    cat: 'Automation',
    blocks: [
      {
        p: 'Automation Scripts -> Generate with AI, from up to 10 test cases. Each test title carries the case code, so results link back to the case:',
      },
      { code: caseTag },
      {
        list: [
          'With a GitHub repository connected, the AI reads the Playwright config, example specs and the page objects and fixtures they import, and follows the same structure.',
          'Check the "check this" notes: they list what the AI had to assume.',
          'Approve, then open a pull request. Veriqa never merges it, and never overwrites a file that changed after generation.',
          'Run starts your GitHub workflow for that file. The workflow needs a workflow_dispatch input named spec.',
        ],
      },
      {
        p: 'Code from your repository is sent to the AI provider. Do not use a free tier that trains on your data for a private repository.',
      },
    ],
  },
  {
    id: 'ci',
    title: 'Connecting CI (GitHub Actions, GitLab)',
    desc: 'Send Playwright results to Veriqa.',
    cat: 'Executions',
    blocks: [
      { h: '1. Install the reporter in your test repository' },
      { code: reporterInstall },
      { h: '2. Add it to the Playwright config' },
      { code: reporterConfig },
      { h: '3. Give your CI these secrets' },
      { code: reporterEnv },
      {
        p: 'Create the token under Settings -> API & integrations. The API address must be reachable from your CI: a localhost address only works when the tests run on the same machine.',
      },
      { h: '4. Workflow' },
      {
        p: 'Test Executions -> Connect CI shows a ready GitHub Actions workflow and a GitLab CI job. Starting runs from Veriqa works with GitHub only.',
      },
      {
        p: 'Tag test titles with the case code (@PAY-12) so results update the matching test case.',
      },
      { h: '5. Optional: tell PR Impact what each test runs' },
      {
        p: 'Attach a coverage file to a test and pull request analysis picks tests by the files they really run, not only by names. A list of paths, { "files": [...] } or Istanbul\'s coverage object all work; only tests linked to a case are kept.',
      },
      { code: coverageAttach },
      { h: '6. Code and tests in different repositories' },
      {
        p: 'If your tests live in one repository and the application code in another, connect the tests repository above, then switch on "My application code is in a different repository" and name the code repository. PR Impact then reads that repository\'s pull requests. Run tests starts your test workflow on its default branch, so it checks what is already deployed to the workflow\'s environment, not the unmerged pull request.',
      },
    ],
  },
  {
    id: 'junit',
    title: 'Results from any test tool (JUnit XML)',
    desc: 'Cypress, Jest, pytest, JUnit, Selenium and others.',
    cat: 'Executions',
    blocks: [
      {
        p: 'Any tool that writes a JUnit XML file can send its results, on every plan. By hand: Test Executions -> ... menu -> Import results (JUnit XML), drop the files; several files become one run (up to 20 MB, 300 files, 5,000 tests). From CI: the same dialog -> Send from CI shows the commands for your test tool and for GitHub Actions, GitLab CI, Jenkins or plain curl. They need an API key as the secret VERIQA_API_TOKEN and must run also when tests failed (if: always()).',
      },
      {
        p: 'Put the code of a test case in the test name (@PAY1234) to link the result to it. JUnit XML has no steps, screenshots or traces; for Playwright use the Veriqa reporter instead.',
      },
    ],
  },
  {
    id: 'schedules',
    title: 'Scheduled test runs and the test report (Team plan)',
    desc: 'Run the automated tests at a set time and get a daily summary.',
    cat: 'Executions',
    blocks: [
      {
        p: 'Test Executions -> Schedules & report -> Add schedule: choose the time, days and time zone, the branch, and what to run: the workflow default, chosen suites and folders (their automated tests at the time of the run, sub-suites included), or a tag or name such as @smoke. A choice is sent as the workflow input grep. A connected GitHub repository is needed; Veriqa starts its workflow. Up to 10 schedules per project; switch one off to pause it, Run now to try it. If a run cannot start, the reason is shown on the schedule and admins are notified. With Slack connected, the channel gets a message when a scheduled run starts (switch it off in Settings -> API & integrations -> Slack) and always when one could not start; Run now posts neither. A run without results after three hours becomes Cancelled.',
      },
      {
        p: 'The tab Test report sends a summary by email and/or Slack at the time you choose: new failures, tests still failing, tests fixed, and scheduled runs that did not work, since the last report. Members can set it up; recipients must have access to the project. Send it chooses between always (also when everything passed) and only when something fails. Nothing is sent when no test ran. Send one to me now emails a preview only to you.',
      },
    ],
  },
  {
    id: 'failures',
    title: 'Understanding AI failure classification',
    desc: 'Evidence, hypotheses and what the percentages mean.',
    cat: 'AI',
    blocks: [
      {
        p: 'Failures with the same error and the same top line of the stack trace are grouped into one cluster. Analyze asks the AI about the cluster.',
      },
      { h: 'Classes' },
      {
        list: [
          'Product bug: the application is wrong.',
          'Test script issue: the test is wrong or out of date.',
          'Environment: servers, network or configuration.',
          'Flaky / timing: it passes and fails without a change.',
          'Test data: missing or unexpected data.',
        ],
      },
      { h: 'Evidence and hypotheses' },
      {
        p: "Evidence is taken from logs, traces and history. A hypothesis is the AI's inference, with its confidence. The percentage is how sure the model says it is, not a measured probability: check before acting.",
      },
      {
        p: "Press Yes to confirm a classification, or Reclassify to correct it. Both are recorded as decided by a person. Analyzing again replaces the AI's answer and clears the ticked investigation steps.",
      },
      {
        p: 'Flaky scores are computed from the last 20 runs of a test (pass and fail taking turns, retries), without AI. A test that passes 10 runs in a row leaves the list by itself. Open a flaky test to see its history, ask the AI why it is unstable (one AI turn), assign it to a teammate or report a bug. A quarantined test still runs in CI and its result is kept, but it does not make the run failed, is left out of the pass rate, creates no failure group and no alert. The CI job on GitHub itself still turns red, because Playwright decides that. Veriqa reminds the person in charge when a quarantined test is stable again (10 passes in a row) or has been out for 14 days.',
      },
    ],
  },
];

const VI_ARTICLES: DocArticle[] = [
  {
    id: 'quickstart',
    title: 'Bắt đầu nhanh: bộ test đầu tiên do AI sinh',
    desc: 'Từ tài liệu yêu cầu tới test case chạy được.',
    cat: 'Bắt đầu',
    blocks: [
      { h: '1. Tạo dự án' },
      {
        p: 'Dự án -> Tạo dự án. Requirement, test case, lần chạy và bug đều thuộc một dự án. Mã dự án (vd. PAY) đứng đầu mã mọi test case.',
      },
      { h: '2. Tải requirement lên' },
      {
        p: 'Yêu cầu -> Tải tài liệu lên: PDF, DOCX, TXT hoặc Markdown, tối đa 20 MB. Không đọc được PDF scan (chỉ có ảnh). Chọn phân tích sau khi tải để có tiêu chí nghiệm thu và rủi ro.',
      },
      { h: '3. Sinh test case' },
      {
        p: 'AI sinh test -> chọn requirement đã phân tích, loại kịch bản và độ sâu rồi bấm sinh. Không gì vào Test case khi bạn chưa chấp nhận.',
      },
      { h: '4. Duyệt và chạy' },
      {
        list: [
          'Chấp nhận case bạn muốn; sửa trong Test case như mọi case khác.',
          'Lần chạy test -> tạo lần chạy: chọn case hoặc suite, môi trường, người thực hiện.',
          'Đánh dấu từng bước; test fail tạo bug bằng một nút.',
        ],
      },
    ],
  },
  {
    id: 'requirements',
    title: 'Viết requirement để AI phân tích tốt',
    desc: 'Điều gì giúp ra tiêu chí nghiệm thu chất lượng.',
    cat: 'Yêu cầu',
    blocks: [
      {
        p: 'AI chỉ biết những gì tài liệu viết ra, không biết sản phẩm của bạn.',
      },
      {
        list: [
          'Mỗi câu một quy tắc: "Mỗi đơn chỉ áp một voucher".',
          'Ghi giới hạn bằng số: tối thiểu, tối đa, độ dài, thời gian chờ.',
          'Nói rõ khi vi phạm thì sao, kể cả thông báo người dùng thấy.',
          'Nêu các vai trò và quyền của từng vai trò.',
          'Liệt kê trạng thái của đối tượng (đơn: mới -> đã trả -> đã giao) và chuyển đổi nào không được phép.',
          'Viết bằng chữ. Quy tắc chỉ nằm trong hình hay sơ đồ sẽ không được đọc.',
          'Tài liệu quá dài thì tách theo tính năng: kết quả sắc hơn và không bị cắt.',
        ],
      },
      {
        p: 'Sau khi phân tích, bạn có thể tự thêm tiêu chí hoặc gắn test case có sẵn vào tiêu chí để đủ ma trận truy vết.',
      },
    ],
  },
  {
    id: 'generation',
    title: 'Điều chỉnh việc AI sinh test',
    desc: 'Loại kịch bản, độ sâu và yêu cầu thêm.',
    cat: 'AI',
    blocks: [
      { h: 'Loại kịch bản' },
      {
        p: 'Positive, negative, giá trị biên, phân vùng tương đương, bảng quyết định, chuyển trạng thái, đoán lỗi và bảo mật. Chỉ chọn cái tính năng cần: ít loại thì danh sách duyệt ngắn hơn.',
      },
      { h: 'Độ sâu' },
      {
        p: 'Smoke phủ luồng chính, Standard phủ mọi tiêu chí, Deep thêm tổ hợp và trường hợp biên. Con số là mức trần, không phải mục tiêu.',
      },
      { h: 'Yêu cầu thêm' },
      {
        p: 'Ghi ngôn ngữ cần viết, định dạng dữ liệu ("VND có dấu phân cách"), tài khoản test giả định, hoặc phần cần bỏ qua.',
      },
      { h: 'Duyệt' },
      {
        p: 'Đọc từng case trước khi chấp nhận: AI có thể bịa ra quy tắc tài liệu không có. Sinh test tốn ngân sách AI hằng tháng của workspace, do người vận hành server đặt.',
      },
    ],
  },
  {
    id: 'scripts',
    title: 'Quy ước script Playwright',
    desc: 'Script được sinh thế nào và vào repo ra sao.',
    cat: 'Tự động hoá',
    blocks: [
      {
        p: 'Script tự động -> sinh bằng AI, từ tối đa 10 test case. Tiêu đề mỗi test mang mã case để kết quả nối về đúng case:',
      },
      { code: caseTag },
      {
        list: [
          'Khi đã kết nối repo GitHub, AI đọc cấu hình Playwright, spec mẫu cùng page object và fixture được import, rồi viết theo cùng cấu trúc.',
          'Xem kỹ các ghi chú cần kiểm tra: đó là những điều AI phải giả định.',
          'Duyệt rồi mở pull request. Veriqa không bao giờ merge, và không ghi đè file đã đổi sau khi sinh.',
          'Run chạy workflow GitHub của bạn cho file đó. Workflow cần input workflow_dispatch tên spec.',
        ],
      },
      {
        p: 'Code trong repo được gửi cho nhà cung cấp AI. Đừng dùng gói miễn phí có huấn luyện trên dữ liệu của bạn cho repo riêng tư.',
      },
    ],
  },
  {
    id: 'ci',
    title: 'Kết nối CI (GitHub Actions, GitLab)',
    desc: 'Gửi kết quả Playwright về Veriqa.',
    cat: 'Chạy test',
    blocks: [
      { h: '1. Cài reporter trong repo test' },
      { code: reporterInstall },
      { h: '2. Thêm vào cấu hình Playwright' },
      { code: reporterConfig },
      { h: '3. Khai báo secret cho CI' },
      { code: reporterEnv },
      {
        p: 'Tạo token ở Cài đặt -> API & tích hợp. CI phải truy cập được địa chỉ API: địa chỉ localhost chỉ dùng được khi test chạy trên cùng máy.',
      },
      { h: '4. Workflow' },
      {
        p: 'Lần chạy test -> Connect CI có sẵn workflow GitHub Actions và job GitLab CI. Chạy test từ Veriqa hiện chỉ hỗ trợ GitHub.',
      },
      {
        p: 'Gắn mã case (@PAY-12) vào tiêu đề test để kết quả cập nhật đúng test case.',
      },
      { h: '5. Không bắt buộc: cho PR Impact biết mỗi test chạy qua file nào' },
      {
        p: 'Đính kèm file coverage vào test thì phân tích pull request chọn test theo file nó thật sự chạy qua, không chỉ đoán theo tên. Nhận danh sách đường dẫn, { "files": [...] } hoặc object coverage của Istanbul; chỉ test đã gắn mã case mới được lưu.',
      },
      { code: coverageAttach },
      { h: '6. Code và test ở hai repo khác nhau' },
      {
        p: 'Nếu test nằm ở một repo còn code ứng dụng ở repo khác, hãy kết nối repo test ở trên, rồi bật "Code ứng dụng nằm ở repo khác" và nhập repo code. PR Impact sẽ đọc pull request của repo đó. Run tests chạy workflow của repo test ở nhánh mặc định, nên kiểm tra phần đã được deploy vào môi trường của workflow, chưa phải pull request chưa merge.',
      },
    ],
  },
  {
    id: 'junit',
    title: 'Kết quả từ mọi công cụ test (JUnit XML)',
    desc: 'Cypress, Jest, pytest, JUnit, Selenium và nhiều công cụ khác.',
    cat: 'Chạy test',
    blocks: [
      {
        p: 'Công cụ nào ghi được file JUnit XML đều gửi kết quả về Veriqa được, gói nào cũng dùng được. Bằng tay: Lần chạy test -> menu ... -> Nhập kết quả (JUnit XML), thả file vào; nhiều file gộp thành một run (tối đa 20 MB, 300 file, 5.000 test). Từ CI: cũng hộp thoại đó -> Gửi từ CI có sẵn lệnh cho công cụ test của bạn và cho GitHub Actions, GitLab CI, Jenkins hoặc curl. Cần một API key làm secret VERIQA_API_TOKEN, và bước gửi phải chạy cả khi test lỗi (if: always()).',
      },
      {
        p: 'Ghi mã test case vào tên test (@PAY1234) để nối kết quả với case đó. JUnit XML không có các bước, ảnh chụp hay trace; với Playwright hãy dùng reporter của Veriqa.',
      },
    ],
  },
  {
    id: 'schedules',
    title: 'Hẹn giờ chạy test và báo cáo test (gói Team)',
    desc: 'Chạy test tự động theo giờ và nhận bản tóm tắt mỗi ngày.',
    cat: 'Chạy test',
    blocks: [
      {
        p: 'Lần chạy test -> Hẹn giờ & báo cáo -> Thêm lịch: chọn giờ, các ngày và múi giờ, nhánh, và chạy gì: theo workflow, các suite và thư mục đã chọn (các test tự động có trong đó lúc chạy, gồm cả suite con), hoặc tag hay tên như @smoke. Lựa chọn được gửi qua input grep của workflow. Cần kết nối repository GitHub; Veriqa khởi chạy workflow của repo đó. Mỗi project tối đa 10 lịch; tắt công tắc để tạm dừng, Chạy ngay để thử. Nếu không chạy được, lý do hiện trên lịch và admin nhận thông báo. Khi đã kết nối Slack, kênh nhận tin khi lịch bắt đầu chạy (tắt được trong Cài đặt -> API & integrations -> Slack) và luôn nhận tin khi lịch không chạy được; Chạy ngay không gửi hai tin này. Run không có kết quả sau ba giờ chuyển sang Cancelled.',
      },
      {
        p: 'Tab Báo cáo test gửi bản tóm tắt qua email và/hoặc Slack vào giờ bạn chọn: lỗi mới, test vẫn lỗi, test đã sửa và lịch chạy gặp sự cố, tính từ báo cáo trước. Member trở lên cài đặt được; người nhận phải vào được project. Mục Khi nào gửi cho chọn luôn gửi (kể cả khi mọi test đều đạt) hoặc chỉ gửi khi có lỗi. Không có test nào chạy thì không gửi. Gửi thử cho tôi chỉ gửi email cho chính bạn.',
      },
    ],
  },
  {
    id: 'failures',
    title: 'Hiểu cách AI phân loại lỗi',
    desc: 'Bằng chứng, giả thuyết và ý nghĩa phần trăm.',
    cat: 'AI',
    blocks: [
      {
        p: 'Các lỗi có cùng thông báo và cùng dòng đầu của stack trace được gom thành một cụm. Phân tích là hỏi AI về cụm đó.',
      },
      { h: 'Các loại' },
      {
        list: [
          'Product bug: ứng dụng sai.',
          'Test script issue: test sai hoặc lỗi thời.',
          'Environment: máy chủ, mạng hoặc cấu hình.',
          'Flaky / timing: lúc pass lúc fail dù không đổi gì.',
          'Test data: thiếu hoặc sai dữ liệu.',
        ],
      },
      { h: 'Bằng chứng và giả thuyết' },
      {
        p: 'Bằng chứng lấy từ log, trace và lịch sử. Giả thuyết là suy luận của AI kèm độ tin cậy. Phần trăm là mức model tự đánh giá, không phải xác suất đo được: kiểm tra trước khi làm.',
      },
      {
        p: 'Bấm Đúng để xác nhận phân loại, hoặc Phân loại lại để sửa. Cả hai được ghi là do người quyết định. Phân tích lại sẽ thay câu trả lời của AI và bỏ các bước đã tick.',
      },
      {
        p: 'Điểm flaky tính từ các lần đổi pass/fail gần đây, không dùng AI. Test flaky có thể được cách ly.',
      },
    ],
  },
];

function flattenArticle(article: DocArticle): string {
  const parts: string[] = [`[${article.cat}] ${article.title}`, article.desc];
  for (const block of article.blocks) {
    if ('h' in block) parts.push(`\n## ${block.h}`);
    else if ('p' in block) parts.push(block.p);
    else if ('list' in block)
      parts.push(block.list.map((item) => `- ${item}`).join('\n'));
    else if ('code' in block) parts.push(`\`\`\`\n${block.code}\n\`\`\``);
  }
  return parts.join('\n').trim();
}

const GUIDE_TITLES: Record<string, string> = {
  quickstart: 'Setup Guide: Quickstart workflow',
  testomatImport: 'Setup Guide: Importing test cases from Testomat.io',
  archiveAndDelete: 'Guide: Archive, soft-delete, restore, and Empty archive',
  ciCdAndGitHub: 'Setup Guide: CI/CD and GitHub integration',
  prImpact: 'Guide: GitHub PR Impact Analysis',
  visualRegression: 'Guide: Visual Regression testing',
  selfHealing: 'Guide: Self-Healing Locators',
  aiExplorer: 'Guide: Autonomous AI Explorer',
  mcpAndOAuth: 'Setup Guide: MCP Server & OAuth authorization',
  notificationsAndSlack: 'Setup Guide: Notifications and Slack alerts',
  securityAndAuth: 'Guide: Authentication, OTP, SSO & Cloudflare Turnstile',
  analyticsAndTraffic: 'Guide: QA Analytics and Google Analytics (GA4)',
};

const SCREEN_GROUPS: { key: string; title: string; routes: string[] }[] = [
  {
    key: 'planning',
    title:
      'Screen Directory: Dashboard, Projects, Requirements & Test Management',
    routes: [
      '/dashboard',
      '/projects',
      '/requirements',
      '/test-generator',
      '/test-cases',
      '/shared-steps',
      '/test-plans',
    ],
  },
  {
    key: 'execution',
    title: 'Screen Directory: Executions, Bugs, Failure Analysis & Analytics',
    routes: ['/executions', '/bugs', '/failure-analysis', '/analytics'],
  },
  {
    key: 'automation',
    title:
      'Screen Directory: Automation, PR Impact, Self-Healing, Visual & AI Explorer',
    routes: [
      '/automation',
      '/pull-requests',
      '/self-healing',
      '/visual-regression',
      '/ai-explorer',
    ],
  },
  {
    key: 'settings',
    title: 'Screen Directory: Settings, Billing & Checkout',
    routes: ['/settings', '/settings/billing/checkout'],
  },
];

/**
 * Builds the complete, self-contained chunk corpus indexed into
 * `assistant_doc_chunks` for semantic RAG search.
 */
export function buildDocChunks(): AssistantDocChunkInput[] {
  const knowledge = buildVeriqaKnowledge();
  const chunks: AssistantDocChunkInput[] = [];

  // 1. In-app documentation articles (EN + VI)
  for (const article of EN_ARTICLES) {
    chunks.push({
      source: `docs:${article.id}:en`,
      title: article.title,
      lang: 'en',
      content: flattenArticle(article),
    });
  }
  for (const article of VI_ARTICLES) {
    chunks.push({
      source: `docs:${article.id}:vi`,
      title: article.title,
      lang: 'vi',
      content: flattenArticle(article),
    });
  }

  // 2. Product overview, public pages & auth pages
  const overview = knowledge.productOverview;
  chunks.push({
    source: 'overview:product',
    title: 'Veriqa Product Overview, Landing Page & Public Pages',
    lang: 'all',
    content: [
      `${overview.name} — ${overview.tagline}`,
      overview.positioning,
      '\nPublic Pages:',
      ...Object.entries(overview.publicPages).map(
        ([route, desc]) => `- ${route}: ${desc}`,
      ),
      '\nAuth Pages:',
      ...Object.entries(overview.authPages).map(
        ([route, desc]) => `- ${route}: ${desc}`,
      ),
    ].join('\n'),
  });

  // 3. Screen directory grouped by area
  const screens = knowledge.screenDirectory as Record<string, string>;
  for (const group of SCREEN_GROUPS) {
    const lines = group.routes
      .filter((r) => Boolean(screens[r]))
      .map((r) => `- ${r}: ${screens[r]}`);
    if (lines.length) {
      chunks.push({
        source: `screens:${group.key}`,
        title: group.title,
        lang: 'all',
        content: lines.join('\n'),
      });
    }
  }

  // 4. Billing plans & AI turn weights
  const planLines = knowledge.plans.map((p) => {
    const price =
      p.monthlyPriceVnd !== null
        ? `${p.monthlyPriceVnd.toLocaleString('en-US')} VND/mo (annual ${p.annualMonthlyPriceVnd?.toLocaleString('en-US') ?? '-'} VND/mo)`
        : 'Custom pricing';
    return `- ${p.name} (${p.id}): ${price} | editors: ${p.limits.editors}, projects: ${p.limits.projects}, testCases: ${p.limits.testCases}, aiTurnsPerMonth: ${p.limits.aiTurnsPerMonth}, retentionDays: ${p.limits.retentionDays}, storageGb: ${p.limits.storageGb} | features: ${p.enabledFeatures.join(', ')}`;
  });
  chunks.push({
    source: 'billing:plans',
    title: 'Veriqa Billing Plans, Limits, Features & AI Turn Weights',
    lang: 'all',
    content: [
      'Workspace billing plans (one price per workspace, applies to all projects in the workspace):',
      ...planLines,
      `\nAI turn weights: assistantChat=${knowledge.aiTurnWeights.assistantChat}, aiExplorer=${knowledge.aiTurnWeights.aiExplorer}, otherAiJobs=${knowledge.aiTurnWeights.otherAiJobs}.`,
    ].join('\n'),
  });

  // 5. Roles & permissions
  const rbac = knowledge.rolesAndPermissions;
  chunks.push({
    source: 'rbac:roles',
    title: 'Roles & Permissions Matrix (Workspace & Per-Project)',
    lang: 'all',
    content: [
      `Hierarchy: ${rbac.hierarchy}`,
      '\nOwner:',
      ...rbac.owner.map((x) => `- ${x}`),
      '\nAdmin:',
      ...rbac.admin.map((x) => `- ${x}`),
      '\nMember:',
      ...rbac.member.map((x) => `- ${x}`),
      '\nViewer:',
      ...rbac.viewer.map((x) => `- ${x}`),
      `\nPer-project roles: ${rbac.perProjectRoles}`,
    ].join('\n'),
  });

  // 6. Setup guides
  for (const [key, steps] of Object.entries(knowledge.setupGuides)) {
    chunks.push({
      source: `guide:${key}`,
      title: GUIDE_TITLES[key] ?? `Guide: ${key}`,
      lang: 'all',
      content: steps.join('\n'),
    });
  }

  return chunks;
}
