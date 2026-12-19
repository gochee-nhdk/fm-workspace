import {
  freeTranslate,
  offlineDictionaryTranslate,
  localTransform,
  WritingToolAction,
  sanitizeAiWritingOutput,
  isStableFlashGeminiModel,
  sortGeminiModelsNewestFirst,
  extractGeminiCandidateText,
} from './writingToolsService.js';
import { extractGeminiInteractionsText } from './geminiModelRegistry.js';

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`[PASS] ${message}`);
    passed++;
  } else {
    console.error(`[FAIL] ${message}`);
    failed++;
  }
}

async function runTests() {
  console.log('=== WRITING TOOLS COMPREHENSIVE UNIT TESTS ===\n');

  // Test 1: Offline Dictionary Translation
  console.log('--- TEST GROUP 1: Offline Dictionary & Term Translation ---');
  const en1 = offlineDictionaryTranslate('bút', 'en');
  assert(en1.toLowerCase() === 'pen', 'Translates "bút" to "pen"');

  const en2 = offlineDictionaryTranslate('nhà cung cấp', 'en');
  assert(en2.toLowerCase().includes('supplier'), 'Translates "nhà cung cấp" to "supplier"');

  const en3 = offlineDictionaryTranslate('hợp đồng', 'en');
  assert(en3.toLowerCase().includes('contract'), 'Translates "hợp đồng" to "contract"');

  const vi1 = offlineDictionaryTranslate('supplier', 'vi');
  assert(vi1.toLowerCase().includes('nhà cung cấp'), 'Translates "supplier" to "nhà cung cấp"');

  const vi2 = offlineDictionaryTranslate('report', 'vi');
  assert(vi2.toLowerCase().includes('báo cáo'), 'Translates "report" to "báo cáo"');

  // Test 2: freeTranslate fallback
  console.log('\n--- TEST GROUP 2: freeTranslate Fallback Behavior ---');
  const transRes = await freeTranslate('xin chào', 'en');
  assert(
    typeof transRes === 'string' && transRes.trim().length > 0 && transRes.toLowerCase() !== 'xin chào',
    `freeTranslate("xin chào", "en") translates properly: "${transRes}"`
  );

  // Test 3: Expansion heuristics (no robotic boilerplate)
  console.log('\n--- TEST GROUP 3: Expand Heuristics Quality ---');
  const roboticSuffix = '(bao gồm chi tiết thông số, kiểm tra xác nhận và theo dõi tiến độ thực hiện)';
  const testInputProcurement = 'Mua 50 hộp bút bi';
  const expandedProcurement = localTransform(testInputProcurement, 'expand');
  assert(!expandedProcurement.includes(roboticSuffix), 'Expand removes robotic boilerplate suffix for procurement');
  assert(
    expandedProcurement.includes('nhà cung cấp') || expandedProcurement.includes('báo giá'),
    'Expand adds realistic procurement context'
  );

  const testInputMeeting = 'Họp với khách hàng';
  const expandedMeeting = localTransform(testInputMeeting, 'expand');
  assert(!expandedMeeting.includes(roboticSuffix), 'Expand removes robotic boilerplate suffix for meetings');
  assert(
    expandedMeeting.includes('cuộc họp') || expandedMeeting.includes('nội dung'),
    'Expand adds realistic meeting context'
  );

  const testInputFood = 'Đi ăn phở bò';
  const expandedFood = localTransform(testInputFood, 'expand');
  assert(!expandedFood.includes(roboticSuffix), 'Expand removes robotic boilerplate suffix for daily life');
  assert(
    expandedFood.includes('trải nghiệm') || expandedFood.includes('phù hợp'),
    'Expand adds realistic lifestyle context'
  );

  // Test 4: Action Items extraction
  console.log('\n--- TEST GROUP 4: Action Items Extraction ---');
  const rawNotes = `Kế hoạch tuần này:
1. Gửi báo cáo tồn kho cho sếp
Hôm nay trời rất mát mẻ.
2. Mua văn phòng phẩm mới
Kiểm tra lại hợp đồng vận chuyển`;

  const actionItems = localTransform(rawNotes, 'action_items');
  const actionLines = actionItems.split('\n');
  assert(actionLines.length >= 3, `Extracted ${actionLines.length} action items`);
  assert(
    actionLines.every((line) => line.startsWith('- [ ] ')),
    'All extracted items have markdown checklist format "- [ ] "'
  );
  assert(
    actionLines.some((l) => l.includes('Gửi báo cáo')),
    'Extracted verb line: Gửi báo cáo'
  );
  assert(
    actionLines.some((l) => l.includes('Mua văn phòng phẩm')),
    'Extracted numbered/verb line: Mua văn phòng phẩm'
  );
  assert(
    actionLines.some((l) => l.includes('Kiểm tra')),
    'Extracted verb line: Kiểm tra'
  );

  // Test 5: Verify all 9 Writing Tools actions
  console.log('\n--- TEST GROUP 5: All 9 Writing Tools Coverage ---');
  const allActions: WritingToolAction[] = [
    'summarize',
    'keypoints',
    'professional',
    'concise',
    'proofread',
    'expand',
    'action_items',
    'translate_en',
    'translate_vi',
  ];
  assert(allActions.length === 9, 'All 9 writing tools are recognized and typed');

  for (const act of allActions) {
    const res = localTransform('Nhà cung cấp đã gửi báo cáo hôm nay.', act);
    assert(typeof res === 'string' && res.trim().length > 0, `localTransform works for action: ${act}`);
  }

  // Test 6: Offline translate never returns raw text if words match dictionary
  const enTermRes = localTransform('bút chì', 'translate_en');
  assert(enTermRes.toLowerCase().includes('pencil'), 'localTransform translate_en uses dictionary instead of untranslated text');

  const viTermRes = localTransform('supplier', 'translate_vi');
  assert(viTermRes.toLowerCase().includes('nhà cung cấp'), 'localTransform translate_vi uses dictionary instead of untranslated text');

  // Test 7: AI Output Sanitizer (fixes Image 1 meta-analysis reflection error)
  console.log('\n--- TEST GROUP 7: AI Output Sanitizer (Fix Image 1 Error) ---');

  // Case 7.1: Image 1 exact error structure
  const rawImage1Error = `* Input: "bút"
* Goal: Sửa lỗi chính tả tiếng Việt
* Constraint 1: Chỉ trả về kết quả
* Constraint 2: Không thêm giải thích
Bút bi chuyên dụng phục vụ ký kết hợp đồng.`;
  const sanitized71 = sanitizeAiWritingOutput(rawImage1Error);
  assert(
    sanitized71 === 'Bút bi chuyên dụng phục vụ ký kết hợp đồng.',
    'Sanitizer strips raw meta-analysis preamble (* Input:, * Goal:, * Constraint:)'
  );
  assert(!sanitized71.includes('* Input:'), 'Sanitizer drops * Input: line');
  assert(!sanitized71.includes('* Goal:'), 'Sanitizer drops * Goal: line');
  assert(!sanitized71.includes('* Constraint'), 'Sanitizer drops * Constraint line');

  // Case 7.2: Analysis block with Output / Result label
  const rawWithOutputLabel = `Analysis:
- Target: expand text
- Language: Vietnamese
Output: Mua 100 ram giấy in A4 chất lượng cao.`;
  const sanitized72 = sanitizeAiWritingOutput(rawWithOutputLabel);
  assert(
    sanitized72 === 'Mua 100 ram giấy in A4 chất lượng cao.',
    'Sanitizer extracts clean output following Output: label'
  );

  // Case 7.3: Conversational intro
  const rawWithIntro = `Dưới đây là kết quả sau khi xử lý:
Kiểm tra tiến độ giao hàng trước 17h.`;
  const sanitized73 = sanitizeAiWritingOutput(rawWithIntro);
  assert(
    sanitized73 === 'Kiểm tra tiến độ giao hàng trước 17h.',
    'Sanitizer strips Vietnamese conversational preamble'
  );

  // Case 7.4: Outer code fences
  const rawWithFences = '```markdown\nBáo cáo chi tiết đơn hàng quý 4.\n```';
  const sanitized74 = sanitizeAiWritingOutput(rawWithFences);
  assert(
    sanitized74 === 'Báo cáo chi tiết đơn hàng quý 4.',
    'Sanitizer removes outer markdown code fences'
  );

  // Case 7.5: Enclosing quotes
  const rawWithQuotes = '"Đã thanh toán cho nhà cung cấp."';
  const sanitized75 = sanitizeAiWritingOutput(rawWithQuotes);
  assert(
    sanitized75 === 'Đã thanh toán cho nhà cung cấp.',
    'Sanitizer removes enclosing quotes'
  );

  // Case 7.6: Legitimate checklist & numbered list are preserved
  const checklistInput = '- [ ] Mua văn phòng phẩm\n- [ ] Gửi hợp đồng';
  const sanitizedChecklist = sanitizeAiWritingOutput(checklistInput);
  assert(
    sanitizedChecklist === checklistInput,
    'Sanitizer preserves legitimate markdown checklists'
  );

  const numberedInput = '1. Ý chính thứ nhất\n2. Ý chính thứ hai';
  const sanitizedNumbered = sanitizeAiWritingOutput(numberedInput);
  assert(
    sanitizedNumbered === numberedInput,
    'Sanitizer preserves legitimate numbered points'
  );

  // Case 7.7: Defense-in-depth reconstruction of diff/arrow lists into finished document (Fix Image 1)
  const rawDiffList = `* "Dear NCC" -> Kính gửi Quý Nhà cung cấp,
* "Em gửi anh/chị file PO số 123" -> Chúng tôi xin gửi Quý Công ty đơn đặt hàng số PO-123.
* "Check giúp em nha" -> Kính mong Quý Công ty kiểm tra và phản hồi xác nhận.`;
  const sanitized77 = sanitizeAiWritingOutput(rawDiffList);
  assert(
    !sanitized77.includes('->') && !sanitized77.includes('Dear NCC'),
    'Sanitizer reconstructs diff arrow list and strips original old tokens'
  );
  assert(
    sanitized77.includes('Kính gửi Quý Nhà cung cấp,') &&
    sanitized77.includes('Chúng tôi xin gửi Quý Công ty đơn đặt hàng số PO-123.') &&
    sanitized77.includes('Kính mong Quý Công ty kiểm tra và phản hồi xác nhận.'),
    'Sanitizer extracts replacement text into a complete coherent document'
  );

  // Case 7.8: Exact leaked prompt pattern (* Input text:, * Task:, * Constraint 1:, <think>...</think>)
  const rawLeakedPromptAndThink = `<think>
Let's analyze the user's request step by step.
We need to proofread the Vietnamese sentence carefully.
</think>
* Input text: "gủi báo cáp tồn kho cho ncc"
* Task: Proofread Vietnamese spelling
* Constraint 1: Return only the final text
* Constraint 2: Do not add explanations

Gửi báo cáo tồn kho cho nhà cung cấp.`;
  const sanitized78 = sanitizeAiWritingOutput(rawLeakedPromptAndThink);
  assert(
    sanitized78 === 'Gửi báo cáo tồn kho cho nhà cung cấp.',
    'Sanitizer strips <think> blocks and leaked * Input text: / * Task: / * Constraint lines'
  );
  assert(!sanitized78.includes('<think>'), 'Sanitizer removes <think> tags');
  assert(!sanitized78.includes('* Input text:'), 'Sanitizer removes * Input text: line');
  assert(!sanitized78.includes('* Task:'), 'Sanitizer removes * Task: line');

  // Case 7.9: Blank line normalization
  const rawExcessiveBlanks = 'Đoạn một.\n\n\n\nĐoạn hai.';
  const sanitized79 = sanitizeAiWritingOutput(rawExcessiveBlanks);
  assert(
    sanitized79 === 'Đoạn một.\n\nĐoạn hai.',
    'Sanitizer normalizes 3+ consecutive newlines to double newline'
  );

  // Test 8: Stable Flash Model Filtering & Sorting
  console.log('\n--- TEST GROUP 8: Stable Flash Model Filtering & Sorting ---');
  const mixedModels = [
    'gemini-2.5-pro',
    'gemini-2.5-flash-preview-05-20',
    'gemini-2.0-flash-exp',
    'gemini-2.0-flash-thinking-exp-01-21',
    'gemini-2.5-flash-preview-tts',
    'gemini-2.0-flash-preview-image-generation',
    'gemini-2.0-flash-live-001',
    'gemini-embedding-001',
    'gemini-robotics-er-1.5-preview',
    'gemini-2.5-computer-use-preview',
    'gemini-2.0-flash-lite',
    'gemini-2.0-flash',
    'gemini-2.5-flash-lite',
    'gemini-2.5-flash',
    'gemini-1.5-flash',
    'gemini-3.1-flash-lite',
    'gemini-3.5-flash-lite',
    'gemini-4-hydrogen',
  ];

  assert(isStableFlashGeminiModel('gemini-4-hydrogen'), 'Accepts gemini-4-hydrogen');
  assert(isStableFlashGeminiModel('gemini-3.5-flash-lite'), 'Accepts gemini-3.5-flash-lite');
  assert(isStableFlashGeminiModel('gemini-3.1-flash-lite'), 'Accepts gemini-3.1-flash-lite');
  assert(!isStableFlashGeminiModel('gemini-2.5-flash'), 'Excludes deprecated gemini-2.5-flash');
  assert(!isStableFlashGeminiModel('gemini-2.0-flash'), 'Excludes deprecated gemini-2.0-flash');
  assert(!isStableFlashGeminiModel('gemini-1.5-flash'), 'Excludes deprecated gemini-1.5-flash');
  assert(!isStableFlashGeminiModel('gemini-2.5-flash-preview-05-20'), 'Excludes preview models');
  assert(!isStableFlashGeminiModel('gemini-2.0-flash-exp'), 'Excludes exp models');
  assert(!isStableFlashGeminiModel('gemini-2.0-flash-thinking-exp'), 'Excludes thinking models');
  assert(!isStableFlashGeminiModel('gemini-2.5-pro'), 'Excludes pro models');
  assert(!isStableFlashGeminiModel('gemini-2.5-flash-tts'), 'Excludes tts models');
  assert(!isStableFlashGeminiModel('gemini-2.0-flash-image'), 'Excludes image models');
  assert(!isStableFlashGeminiModel('gemini-2.0-flash-live-001'), 'Excludes live models');
  assert(!isStableFlashGeminiModel('gemini-embedding-001'), 'Excludes embedding models');
  assert(!isStableFlashGeminiModel('gemini-robotics-er-1.5'), 'Excludes robotics models');
  assert(!isStableFlashGeminiModel('gemini-2.5-flash-computer-use'), 'Excludes computer-use models');

  const sortedStable = sortGeminiModelsNewestFirst(mixedModels);
  assert(
    JSON.stringify(sortedStable) ===
      JSON.stringify([
        'gemini-4-hydrogen',
        'gemini-3.5-flash-lite',
        'gemini-3.1-flash-lite',
      ]),
    `sortGeminiModelsNewestFirst filters & orders stable Flash models correctly: ${JSON.stringify(sortedStable)}`
  );

  // Test 9: Extracting non-thought parts from Gemini candidates
  console.log('\n--- TEST GROUP 9: Gemini Candidate Thought-Part Filtering ---');
  const candidateWithThought = {
    candidates: [
      {
        content: {
          parts: [
            { thought: true, text: 'Internal chain-of-thought reasoning that must not leak.' },
            { text: 'Báo cáo tồn kho đã hoàn tất.' },
            { thought: true, text: 'Double-checking formatting.' },
            { text: ' Sẵn sàng gửi duyệt.' },
          ],
        },
      },
    ],
  };
  const extractedText = extractGeminiCandidateText(candidateWithThought);
  assert(
    extractedText === 'Báo cáo tồn kho đã hoàn tất. Sẵn sàng gửi duyệt.',
    `extractGeminiCandidateText ignores thought parts and concatenates visible text: "${extractedText}"`
  );
  assert(
    extractGeminiCandidateText({ candidates: [{ content: { parts: [{ thought: true, text: 'only thought' }] } }] }) === '',
    'extractGeminiCandidateText returns empty string when only thought parts exist'
  );
  assert(
    extractGeminiCandidateText(null) === '',
    'extractGeminiCandidateText safely handles null/malformed response'
  );

  // Test 10: Gemini Interactions API response extraction (outputs + steps fallback)
  console.log('\n--- TEST GROUP 10: Gemini Interactions Text Extraction ---');
  assert(
    extractGeminiInteractionsText({ outputs: [{ type: 'text', text: 'OK outputs' }] }) === 'OK outputs',
    'extractGeminiInteractionsText extracts text from outputs array'
  );
  assert(
    extractGeminiInteractionsText({
      steps: [
        { content: { parts: [{ thought: true, text: 'hidden' }, { text: 'OK steps' }] } },
      ],
    }) === 'OK steps',
    'extractGeminiInteractionsText extracts non-thought text from steps fallback'
  );
  assert(
    extractGeminiInteractionsText({ output: { text: 'OK single output' } }) === 'OK single output',
    'extractGeminiInteractionsText extracts text from single output object'
  );

  console.log(`\n=== TỔNG KẾT KIỂM THỬ WRITING TOOLS: ${passed} ĐẠT, ${failed} THẤT BẠI ===`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Unhandled test error:', err);
  process.exit(1);
});
