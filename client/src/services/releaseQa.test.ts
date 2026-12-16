import {
  detectDatasetFromSheetName,
  detectDatasetFromHeaders,
  DEFAULT_MASK_PASSWORDS,
  ATTACHMENT_ONLY_NOTE_PLACEHOLDER,
  formatNotePlainContentForExcel,
  excelService,
} from './excelService.js';
import { sortLinksWithFavorites } from '../features/workspace/utils/linkSort.js';

function assert(condition: boolean, testName: string) {
  if (condition) {
    console.log(`[PASS] ${testName}`);
  } else {
    console.error(`[FAIL] ${testName}`);
    process.exit(1);
  }
}

function runTests() {
  console.log('=== COMMERCIAL RELEASE QA UNIT TESTS (EXCEL 6-SHEET, MASKING, FAVORITE PINNING) ===\n');

  // 1. Excel 6-sheet detection
  assert(detectDatasetFromSheetName('TỔNG QUAN') === 'IGNORE', '1.1: TỔNG QUAN sheet maps to IGNORE');
  assert(detectDatasetFromSheetName('LINK') === 'LINK', '1.2: LINK sheet maps to LINK');
  assert(detectDatasetFromSheetName('ACCOUNT') === 'ACCOUNT', '1.3: ACCOUNT sheet maps to ACCOUNT');
  assert(detectDatasetFromSheetName('DS CH') === 'STORE', '1.4: DS CH sheet maps to STORE');
  assert(detectDatasetFromSheetName('GHI CHÚ') === 'NOTE', '1.5: GHI CHÚ sheet maps to NOTE');
  assert(detectDatasetFromSheetName('VIỆC CẦN LÀM') === 'TODO', '1.6: VIỆC CẦN LÀM sheet maps to TODO');
  assert(
    detectDatasetFromHeaders(['STT', 'Tiêu đề', 'Danh sách việc (Checklist)', 'Nhắc nhở']) === 'TODO',
    '1.7: Header detection recognizes TODO checklist sheet'
  );
  assert(
    detectDatasetFromHeaders(['STT', 'Tiêu đề', 'Nội dung', 'Thẻ (Tags)', 'Màu sắc', 'Đã ghim']) === 'NOTE',
    '1.8: Header detection recognizes NOTE sheet'
  );

  // 2. Excel analyzeSheetRows for NOTE & TODO
  const notePreview = excelService.analyzeSheetRows(
    'GHI CHÚ',
    'NOTE',
    [
      {
        'Tiêu đề': 'Nhà cung cấp rau củ',
        'Nội dung': 'Liên hệ anh Nam - Đà Lạt',
        'Thẻ (Tags)': 'ncc, rau',
        'Màu sắc': 'emerald',
        'Đã ghim': 'Có',
      },
    ],
    ['Tiêu đề', 'Nội dung', 'Thẻ (Tags)', 'Màu sắc', 'Đã ghim']
  );
  assert(
    notePreview.targetDataset === 'NOTE' &&
      notePreview.validCount === 1 &&
      notePreview.rows[0].title === 'Nhà cung cấp rau củ' &&
      notePreview.rows[0].pinned === true &&
      notePreview.rows[0].color === 'emerald' &&
      notePreview.rows[0].tags.length === 2,
    '2.1: analyzeSheetRows parses GHI CHÚ rows cleanly'
  );

  const todoPreview = excelService.analyzeSheetRows(
    'VIỆC CẦN LÀM',
    'TODO',
    [
      {
        'Tiêu đề': 'Việc đầu tuần',
        'Danh sách việc (Checklist)': '- [ ] Kiểm tồn kho\n- [x] Gửi PO',
        'Màu sắc': 'blue',
        'Đã ghim': 'Không',
      },
    ],
    ['Tiêu đề', 'Danh sách việc (Checklist)', 'Màu sắc', 'Đã ghim']
  );
  assert(
    todoPreview.targetDataset === 'TODO' &&
      todoPreview.validCount === 1 &&
      todoPreview.rows[0].title === 'Việc đầu tuần' &&
      todoPreview.rows[0].checklistContent.includes('Kiểm tồn kho'),
    '2.2: analyzeSheetRows parses VIỆC CẦN LÀM rows cleanly'
  );

  // 3. Default maskPasswords === true
  assert(DEFAULT_MASK_PASSWORDS === true, '3.1: Excel export defaults maskPasswords to true');

  // 4. Attachment-only note placeholder in Excel export
  const imageOnlyText = formatNotePlainContentForExcel({
    content: '<p><br></p><div data-file-id="att_1"></div>',
    images: [{ id: 'att_1', url: 'blob:x', createdAt: '' }],
  });
  assert(
    imageOnlyText === ATTACHMENT_ONLY_NOTE_PLACEHOLDER,
    '4.1: Image/attachment-only note exports informative .fmbackup placeholder'
  );
  const normalNoteText = formatNotePlainContentForExcel({
    content: '<p>Báo giá tháng 12</p>',
    images: [],
  });
  assert(normalNoteText === 'Báo giá tháng 12', '4.2: Text note exports clean stripped text');

  // 5. Favorite pinning sort
  const unsortedLinks = [
    { id: '1', stt: 1, favorite: false },
    { id: '2', stt: 2, favorite: false },
    { id: '3', stt: 3, favorite: true },
    { id: '4', stt: 4, favorite: true },
  ];
  const sorted = sortLinksWithFavorites(unsortedLinks);
  assert(
    sorted.map((x) => x.id).join(',') === '3,4,1,2',
    '5.1: sortLinksWithFavorites pins starred links first while preserving stt order'
  );

  console.log('\n=== ALL COMMERCIAL RELEASE QA UNIT TESTS PASSED! ===');
}

runTests();
