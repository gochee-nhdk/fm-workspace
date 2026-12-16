import XLSX from 'xlsx-js-style';
import {
  LinkItem,
  AccountItem,
  StoreItem,
  QuickNoteItem,
  QuickNoteColor,
  DuplicateStrategy,
  ExcelTargetDataset,
  SheetPreview,
  ImportPreviewResult,
} from '@/types/workspace';
import { idbGetAll, idbBulkPut, idbPut, STORES } from './storage/indexedDb';
import { sealSecret } from './localSecretVault';
import { dataService } from './dataService';
import { noteService } from './noteService';
import { useNoteStore } from '@/stores/note-store';
import { sanitizeUrl } from '@/lib/utils';

const MAX_EXCEL_FILE_BYTES = 25 * 1024 * 1024; // 25 MB safety ceiling
export const DEFAULT_MASK_PASSWORDS = true;
export const ATTACHMENT_ONLY_NOTE_PLACEHOLDER =
  '[Ghi chú chứa ảnh/tệp đính kèm — dùng tệp .fmbackup để sao lưu đầy đủ]';
const VALID_NOTE_COLORS = new Set<QuickNoteColor>(['amber', 'blue', 'emerald', 'purple', 'rose']);

const escapeHtmlText = (raw: string): string =>
  raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const formatNotePlainContentForExcel = (note: Pick<QuickNoteItem, 'content' | 'images'>): string => {
  const rawHtml = note.content || '';
  const stripped = rawHtml
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (stripped) return stripped;
  const hasMedia =
    (Array.isArray(note.images) && note.images.length > 0) ||
    /<img\b|data-file-id=|data-media-type=/i.test(rawHtml);
  return hasMedia ? ATTACHMENT_ONLY_NOTE_PLACEHOLDER : '';
};

// Helper to normalize header string for fuzzy matching
const norm = (str: any): string => {
  if (!str) return '';
  return String(str)
    .trim()
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
};

// Sanitize cell input to prevent oversized payloads and control character glitches
export const sanitizeCellInput = (val: any, maxLength = 1000): string => {
  if (val === undefined || val === null) return '';
  let str = String(val).trim();
  str = str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  if (str.length > maxLength) {
    str = str.slice(0, maxLength);
  }
  return str;
};

// Shield strings against spreadsheet formula injection (=, +, -, @)
export const shieldFormula = (val: string): string => {
  if (!val) return '';
  if (/^[=+\-@\t\r]/.test(val)) {
    return `'${val}`;
  }
  return val;
};

// Automatic detection of target dataset from sheet name
export const detectDatasetFromSheetName = (
  sheetName: string
): ExcelTargetDataset => {
  const clean = norm(sheetName);
  if (clean.includes('tongquan') || clean.includes('summary') || clean.includes('overview')) {
    return 'IGNORE';
  }
  if (clean.includes('vieccanlam') || clean.includes('todo') || clean.includes('checklist')) {
    return 'TODO';
  }
  if (clean.includes('ghichu') || clean === 'note' || clean === 'notes' || clean.includes('quicknote')) {
    return 'NOTE';
  }
  if (clean.includes('link') || clean.includes('lienket') || clean.includes('shortcut')) {
    return 'LINK';
  }
  if (
    clean.includes('account') ||
    clean.includes('taikhoan') ||
    clean.includes('matkhau') ||
    clean.includes('credential') ||
    clean.includes('pass')
  ) {
    return 'ACCOUNT';
  }
  if (
    clean.includes('dsch') ||
    clean.includes('cuahang') ||
    clean.includes('store') ||
    clean.includes('shop')
  ) {
    return 'STORE';
  }
  return 'IGNORE';
};

// Automatic detection of target dataset from detected column headers
export const detectDatasetFromHeaders = (
  headers: string[]
): ExcelTargetDataset => {
  const normHeaders = headers.map(norm);
  let scoreAccount = 0;
  let scoreStore = 0;
  let scoreLink = 0;
  let scoreNote = 0;
  let scoreTodo = 0;

  for (const h of normHeaders) {
    if (['password', 'matkhau', 'pass', 'pwd', 'username', 'tendangnhap', 'user', 'taikhoan', 'acc', 'login', 'software', 'phanmem'].some(k => h.includes(k))) {
      scoreAccount += 2;
    }
    if (['storecode', 'mach', 'macuahang', 'diachi', 'address', 'cuahang', 'maps', 'googlemaps', 'chinhanh'].some(k => h.includes(k))) {
      scoreStore += 2;
    }
    if (['hangmuc', 'link', 'url', 'duongdan', 'web', 'diachiweb', 'tenlink', 'linktruycap', 'danhmuc'].some(k => h.includes(k))) {
      scoreLink += 2;
    }
    if (['checklist', 'danhsachviec', 'vieccanlam', 'nhacnho'].some(k => h.includes(k))) {
      scoreTodo += 3;
    }
    if (['tieude', 'noidung', 'thetags', 'daghim', 'mausac'].some(k => h.includes(k))) {
      scoreNote += 2;
    }
  }

  if (scoreTodo >= 3 && scoreTodo >= scoreNote) return 'TODO';
  if (scoreNote >= 4 && scoreNote > scoreLink && scoreNote > scoreAccount && scoreNote > scoreStore) return 'NOTE';
  if (scoreAccount >= 2 && scoreAccount >= scoreStore && scoreAccount >= scoreLink) return 'ACCOUNT';
  if (scoreStore >= 2 && scoreStore >= scoreAccount && scoreStore >= scoreLink) return 'STORE';
  if (scoreLink >= 2) return 'LINK';
  return 'IGNORE';
};

export interface ExtractedSheetData {
  headers: string[];
  rows: Record<string, any>[];
  detectedHeaderRowIndex: number;
}

// Smart Header Sniffing: searches first 12 rows for the row containing true column names
export const extractStructuredRows = (worksheet: XLSX.WorkSheet): ExtractedSheetData => {
  if (!worksheet) return { headers: [], rows: [], detectedHeaderRowIndex: 0 };
  const grid: any[][] = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });
  if (!grid || grid.length === 0) return { headers: [], rows: [], detectedHeaderRowIndex: 0 };

  const knownHeaderKeywords = [
    'stt', 'no', 'hangmuc', 'ten', 'name', 'link', 'url', 'duongdan', 'note', 'ghichu', 'category', 'nhom', 'danhmuc',
    'software', 'phanmem', 'hethong', 'username', 'tendangnhap', 'user', 'taikhoan', 'password', 'matkhau', 'pass', 'pwd',
    'storecode', 'mach', 'macuahang', 'address', 'diachi', 'maps', 'googlemaps', 'type', 'loai', 'cuahang', 'chinhanh'
  ];

  let bestRowIdx = 0;
  let maxScore = -1;

  // Sniff up to first 12 rows for the row with highest keyword match
  const maxScanRows = Math.min(12, grid.length);
  for (let r = 0; r < maxScanRows; r++) {
    const row = grid[r];
    if (!Array.isArray(row) || row.length === 0) continue;
    let score = 0;
    for (const cell of row) {
      const nc = norm(cell);
      if (nc && knownHeaderKeywords.some(kw => nc === kw || nc.includes(kw))) {
        score += 1;
      }
    }
    if (score > maxScore) {
      maxScore = score;
      bestRowIdx = r;
    }
  }

  const rawHeaders = grid[bestRowIdx] || [];
  const headers: string[] = rawHeaders.map((h, i) => {
    const trimmed = String(h || '').trim();
    return trimmed || `Col_${i + 1}`;
  });

  const rows: Record<string, any>[] = [];
  for (let r = bestRowIdx + 1; r < grid.length; r++) {
    const rowArr = grid[r];
    if (!Array.isArray(rowArr)) continue;
    // Check if entire row is empty
    const hasData = rowArr.some(cell => cell !== undefined && cell !== null && String(cell).trim() !== '');
    if (!hasData) continue;

    const rowObj: Record<string, any> = {};
    headers.forEach((header, colIdx) => {
      rowObj[header] = rowArr[colIdx] !== undefined ? rowArr[colIdx] : '';
    });
    rows.push(rowObj);
  }

  return {
    headers,
    rows,
    detectedHeaderRowIndex: bestRowIdx,
  };
};

interface ColWidthRule {
  min?: number;
  max?: number;
  defaultWidth?: number;
}

// Calculates visually balanced, proportioned column widths
export const calculateAutoFitCols = (
  rows: Record<string, any>[],
  rules: Record<string, ColWidthRule> = {}
): XLSX.ColInfo[] => {
  if (!rows || rows.length === 0) return [];
  const keys = Object.keys(rows[0]);

  return keys.map((key) => {
    const rule = rules[key] || {};
    const minW = rule.min ?? 12;
    const maxW = rule.max ?? 70;

    let maxChar = key.length;
    for (const row of rows) {
      const val = row[key];
      if (val !== undefined && val !== null) {
        const len = String(val).length;
        if (len > maxChar) maxChar = len;
      }
    }

    // Add +4 chars padding for breathing room
    const calculated = Math.min(Math.max(maxChar + 4, minW), maxW);
    return { wch: rule.defaultWidth ? Math.max(rule.defaultWidth, calculated) : calculated };
  });
};

// Formats a worksheet with executive Apple-grade styling: bold headers with fill, full borders, zebra striping, auto column widths, freeze panes, autofilter
export const applyWorksheetStyles = (
  ws: XLSX.WorkSheet,
  rows: Record<string, any>[],
  colRules: Record<string, ColWidthRule> = {}
) => {
  // 1. Proportional Column Widths
  ws['!cols'] = calculateAutoFitCols(rows, colRules);

  // 2. AutoFilter across entire data table
  if (ws['!ref']) {
    ws['!autofilter'] = { ref: ws['!ref'] };
  }

  // 3. Freeze Header Row (Row 1 stays fixed when scrolling)
  ws['!views'] = [{ state: 'frozen', ySplit: 1 }];

  // 4. Set comfortable row heights: 30pt for header, 22pt for data rows
  ws['!rows'] = [{ hpt: 30 }, ...rows.map(() => ({ hpt: 22 }))];

  // 5. Apply full cell styling (borders, bold headers, fills, alignments)
  if (!ws['!ref']) return;
  const range = XLSX.utils.decode_range(ws['!ref']);

  const thinBorder = {
    top: { style: 'thin', color: { rgb: 'CBD5E1' } },
    bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
    left: { style: 'thin', color: { rgb: 'CBD5E1' } },
    right: { style: 'thin', color: { rgb: 'CBD5E1' } },
  };

  const headerBorder = {
    top: { style: 'thin', color: { rgb: '005BB5' } },
    bottom: { style: 'medium', color: { rgb: '003E8A' } },
    left: { style: 'thin', color: { rgb: '3898FF' } },
    right: { style: 'thin', color: { rgb: '3898FF' } },
  };

  // Inspect headers for smart column alignments
  const headerKeys: string[] = [];
  for (let C = range.s.c; C <= range.e.c; ++C) {
    const cellAddress = XLSX.utils.encode_cell({ r: 0, c: C });
    const cell = ws[cellAddress];
    headerKeys.push(cell ? String(cell.v || '').trim().toLowerCase() : '');
  }

  for (let R = range.s.r; R <= range.e.r; ++R) {
    const isHeader = R === 0;
    const isEvenRow = R % 2 === 0;

    for (let C = range.s.c; C <= range.e.c; ++C) {
      const cellAddress = XLSX.utils.encode_cell({ r: R, c: C });
      if (!ws[cellAddress]) {
        // Ensure empty cell exists for border continuity
        ws[cellAddress] = { t: 's', v: '' };
      }
      const cell = ws[cellAddress];
      const headerName = headerKeys[C] || '';

      if (isHeader) {
        cell.s = {
          fill: { fgColor: { rgb: '0071E3' } },
          font: {
            name: 'Segoe UI',
            sz: 11,
            bold: true,
            color: { rgb: 'FFFFFF' },
          },
          alignment: {
            vertical: 'center',
            horizontal: 'center',
            wrapText: true,
          },
          border: headerBorder,
        };
      } else {
        // Center alignment for STT, codes, dates, boolean tags
        const isCenterCol =
          headerName === 'stt' ||
          headerName === 'no' ||
          headerName.includes('mã') ||
          headerName.includes('ngày') ||
          headerName.includes('thích') ||
          headerName.includes('loại');

        cell.s = {
          fill: {
            fgColor: { rgb: isEvenRow ? 'F8FAFC' : 'FFFFFF' },
          },
          font: {
            name: 'Segoe UI',
            sz: 10,
            color: { rgb: '1D1D1F' },
          },
          alignment: {
            vertical: 'center',
            horizontal: isCenterCol ? 'center' : 'left',
            wrapText: false,
          },
          border: thinBorder,
        };
      }
    }
  }
};

class ExcelService {
  // Read and parse uploaded file into SheetJS workbook
  async readWorkbook(file: File): Promise<XLSX.WorkBook> {
    if (file.size > MAX_EXCEL_FILE_BYTES) {
      throw new Error(`File Excel quá lớn (${(file.size / (1024 * 1024)).toFixed(1)} MB). Giới hạn tối đa là 25 MB.`);
    }
    const arrayBuffer = await file.arrayBuffer();
    return XLSX.read(arrayBuffer, { type: 'array' });
  }

  // Helper to sniff any URL in a row if link column was missing or empty
  private detectUrlInRow(row: Record<string, any>): string {
    for (const val of Object.values(row)) {
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (/^(https?:\/\/|www\.)[^\s]+$/i.test(trimmed)) {
          return trimmed;
        }
      }
    }
    return '';
  }

  // Generate complete preview of sheets, mapping, valid rows, duplicates
  async generateImportPreview(file: File): Promise<ImportPreviewResult> {
    const workbook = await this.readWorkbook(file);
    const existingLinks = await idbGetAll<LinkItem>(STORES.LINKS);
    const existingAccounts = await idbGetAll<AccountItem>(STORES.ACCOUNTS);
    const existingStores = await idbGetAll<StoreItem>(STORES.STORES);
    const existingNotes = await noteService.getAllNotes().catch(() => []);

    const sheets: SheetPreview[] = [];

    for (const sheetName of workbook.SheetNames) {
      const worksheet = workbook.Sheets[sheetName];
      const extracted = extractStructuredRows(worksheet);

      // 1. Try detect by sheet name
      let targetDataset = detectDatasetFromSheetName(sheetName);
      // 2. If sheet name is generic (Sheet1, Data...), auto-detect by column headers!
      if (targetDataset === 'IGNORE' && extracted.headers.length > 0 && !norm(sheetName).includes('tongquan')) {
        targetDataset = detectDatasetFromHeaders(extracted.headers);
      }

      const preview = this.analyzeSheetRows(
        sheetName,
        targetDataset,
        extracted.rows,
        extracted.headers,
        existingLinks,
        existingAccounts,
        existingStores,
        existingNotes
      );
      sheets.push(preview);
    }

    return {
      fileName: file.name,
      fileSize: file.size,
      sheets,
    };
  }

  // Re-analyze a single sheet when user changes the target dataset dropdown
  async reanalyzeSheet(
    file: File,
    sheetName: string,
    newDataset: ExcelTargetDataset
  ): Promise<SheetPreview> {
    const workbook = await this.readWorkbook(file);
    const existingLinks = await idbGetAll<LinkItem>(STORES.LINKS);
    const existingAccounts = await idbGetAll<AccountItem>(STORES.ACCOUNTS);
    const existingStores = await idbGetAll<StoreItem>(STORES.STORES);
    const existingNotes = await noteService.getAllNotes().catch(() => []);
    const worksheet = workbook.Sheets[sheetName];
    const extracted = extractStructuredRows(worksheet);

    return this.analyzeSheetRows(
      sheetName,
      newDataset,
      extracted.rows,
      extracted.headers,
      existingLinks,
      existingAccounts,
      existingStores,
      existingNotes
    );
  }

  // Analyze rows for a sheet with designated dataset
  analyzeSheetRows(
    sheetName: string,
    targetDataset: ExcelTargetDataset,
    rawRows: Record<string, any>[],
    headers: string[] = [],
    existingLinks: LinkItem[] = [],
    existingAccounts: AccountItem[] = [],
    existingStores: StoreItem[] = [],
    existingNotes: QuickNoteItem[] = []
  ): SheetPreview {
    if (targetDataset === 'IGNORE' || rawRows.length === 0) {
      return {
        sheetName,
        targetDataset,
        totalRows: rawRows.length,
        validCount: 0,
        invalidCount: rawRows.length,
        duplicateCount: 0,
        rows: [],
        errors: [],
      };
    }

    let validCount = 0;
    let invalidCount = 0;
    let duplicateCount = 0;
    const errors: string[] = [];
    const parsedRows: any[] = [];

    // All available header keys from extracted headers or sample row
    const headerKeys = headers.length > 0 ? headers : Object.keys(rawRows[0] || {});

    const findCol = (aliases: string[]) => {
      return headerKeys.find((k) => {
        const nk = norm(k);
        return aliases.some((a) => nk === norm(a) || nk.includes(norm(a)) || norm(a).includes(nk));
      });
    };

    if (targetDataset === 'LINK') {
      const colStt = findCol(['stt', 'no', 'sothutu', 'order', 'index', 'sttlink']);
      const colHangMuc = findCol(['hangmuc', 'ten', 'name', 'title', 'hethong', 'linktf', 'congcu', 'tieude', 'chucnang', 'mota', 'noidung', 'congviec', 'ungdung', 'dichvu', 'duan', 'tenlink', 'tenhethong', 'item']);
      const colLink = findCol(['link', 'url', 'duongdan', 'web', 'diachiweb', 'linktruycap', 'trangchu', 'website', 'addressweb', 'lienket']);
      const colNote = findCol(['note', 'ghichu', 'mota', 'chuthich', 'chitiet', 'thongtin', 'phanquyen']);
      const colCategory = findCol(['category', 'nhom', 'danhmuc', 'phanloai', 'loai', 'chude', 'tag', 'phongban', 'bophan']);

      rawRows.forEach((row, idx) => {
        let rawHangMuc = colHangMuc ? row[colHangMuc] : '';
        let rawLink = colLink ? row[colLink] : '';

        // Fallback: If link is empty, sniff any URL in the row
        if (!rawLink) {
          rawLink = this.detectUrlInRow(row);
        }

        // Fallback: If hangMuc is empty, find the first string value that isn't a URL or number
        if (!rawHangMuc) {
          const stringVals = Object.values(row).filter(v => v !== undefined && v !== null && String(v).trim() !== '');
          const candidate = stringVals.find(v => !/^(https?:\/\/|www\.)/i.test(String(v).trim()) && isNaN(Number(v)));
          if (candidate) {
            rawHangMuc = String(candidate);
          }
        }

        const hangMuc = sanitizeCellInput(rawHangMuc, 200);
        const rawLinkSanitized = sanitizeCellInput(rawLink, 1000);
        const link = rawLinkSanitized ? sanitizeUrl(rawLinkSanitized) : '';
        const note = sanitizeCellInput(colNote ? row[colNote] : '', 500);
        const category = sanitizeCellInput(colCategory ? row[colCategory] : 'Chung', 100) || 'Chung';
        const stt = colStt && !isNaN(Number(row[colStt])) ? Number(row[colStt]) : idx + 1;

        // Zero-loss check: if row has any non-blank value, accept it
        const hasAnyContent = Object.values(row).some(v => v !== undefined && v !== null && String(v).trim() !== '');
        if (!hasAnyContent && !hangMuc && !link) {
          invalidCount++;
          return;
        }

        const isDuplicate = existingLinks.some(
          (ex) =>
            norm(ex.hangMuc) === norm(hangMuc) ||
            (link && norm(ex.link) === norm(link))
        );

        if (isDuplicate) duplicateCount++;
        validCount++;

        parsedRows.push({
          stt,
          hangMuc: hangMuc || (link ? `Liên kết: ${link.replace(/^https?:\/\//i, '').slice(0, 30)}` : 'Liên kết không tên'),
          link,
          note,
          category: category || 'Chung',
          isDuplicate,
        });
      });
    } else if (targetDataset === 'ACCOUNT') {
      const colStt = findCol(['stt', 'no', 'order', 'index']);
      const colSoftware = findCol(['software', 'phanmem', 'hethong', 'ungdung', 'app', 'tool', 'tenphanmem', 'tenhethong', 'dichvu', 'service', 'trangweb', 'web', 'nentang']);
      const colUser = findCol(['username', 'tendangnhap', 'user', 'taikhoan', 'acc', 'login', 'email', 'mail', 'sdt', 'taikhoandangnhap', 'id', 'account', 'nguoidung']);
      const colPass = findCol(['password', 'matkhau', 'pass', 'pwd', 'secret', 'key', 'pin', 'mk', 'matma']);
      const colLink = findCol(['link', 'url', 'duongdan', 'web', 'diachiweb', 'linkdangnhap', 'trangchu']);
      const colNote = findCol(['note', 'ghichu', 'chuthich', 'phanquyen', 'role', 'mota', 'chitiet']);

      rawRows.forEach((row, idx) => {
        let rawSoftware = colSoftware ? row[colSoftware] : '';
        let rawUser = colUser ? row[colUser] : '';
        let rawPass = colPass ? row[colPass] : '';
        let rawLink = colLink ? row[colLink] : '';

        if (!rawLink) {
          rawLink = this.detectUrlInRow(row);
        }

        // Fallback: If software or username missing, deduce from non-empty fields
        const stringVals = Object.values(row).filter(v => v !== undefined && v !== null && String(v).trim() !== '');
        if (!rawSoftware && stringVals.length > 0) {
          rawSoftware = String(stringVals[0]);
        }
        if (!rawUser && stringVals.length > 1) {
          rawUser = String(stringVals[1]);
        }

        const software = sanitizeCellInput(rawSoftware, 200);
        const username = sanitizeCellInput(rawUser, 200);
        const password = sanitizeCellInput(rawPass, 300);
        const rawLinkSanitized = sanitizeCellInput(rawLink, 1000);
        const link = rawLinkSanitized ? sanitizeUrl(rawLinkSanitized) : '';
        const note = sanitizeCellInput(colNote ? row[colNote] : '', 500);
        const stt = colStt && !isNaN(Number(row[colStt])) ? Number(row[colStt]) : idx + 1;

        const hasAnyContent = Object.values(row).some(v => v !== undefined && v !== null && String(v).trim() !== '');
        if (!hasAnyContent && !software && !username) {
          invalidCount++;
          return;
        }

        const isDuplicate = existingAccounts.some(
          (ex) =>
            norm(ex.software) === norm(software) &&
            norm(ex.username) === norm(username)
        );

        if (isDuplicate) duplicateCount++;
        validCount++;

        parsedRows.push({
          stt,
          software: software || 'Hệ thống',
          username,
          password,
          link,
          note,
          isDuplicate,
        });
      });
    } else if (targetDataset === 'STORE') {
      const colCode = findCol(['storecode', 'mach', 'macuahang', 'code', 'ma', 'cuahang', 'stocode', 'storeid', 'tench', 'tencuahang', 'chinhanh', 'machinhanh', 'kho', 'makho', 'pos']);
      const colAddress = findCol(['address', 'diachi', 'dia chi', 'vitri', 'diadiem', 'tinhthanh', 'quan', 'phuong', 'street', 'location']);
      const colMaps = findCol(['googlemaps', 'ggmaps', 'maps', 'bando', 'map', 'toado', 'linkmap', 'linkbando', 'toadogoogle']);
      const colType = findCol(['type', 'loai', 'loaidonvi', 'phanloai', 'hinhthuc', 'status', 'trangthai']);

      rawRows.forEach((row) => {
        let rawCode = colCode ? row[colCode] : '';
        let rawAddress = colAddress ? row[colAddress] : '';
        let rawMaps = colMaps ? row[colMaps] : '';

        if (!rawMaps) {
          rawMaps = this.detectUrlInRow(row);
        }

        // Fallback: If code is missing, try first string column
        if (!rawCode) {
          const stringVals = Object.values(row).filter(v => v !== undefined && v !== null && String(v).trim() !== '');
          if (stringVals.length > 0) rawCode = String(stringVals[0]);
          if (stringVals.length > 1 && !rawAddress) rawAddress = String(stringVals[1]);
        }

        const storeCode = sanitizeCellInput(rawCode, 50).toUpperCase();
        const address = sanitizeCellInput(rawAddress, 500);
        const rawMapsSanitized = sanitizeCellInput(rawMaps, 1000);
        const googleMaps = rawMapsSanitized ? sanitizeUrl(rawMapsSanitized) : '';
        const type = sanitizeCellInput(colType ? row[colType] : 'Standard', 100) || 'Standard';

        const hasAnyContent = Object.values(row).some(v => v !== undefined && v !== null && String(v).trim() !== '');
        if (!hasAnyContent && !storeCode) {
          invalidCount++;
          return;
        }

        const isDuplicate = existingStores.some(
          (ex) => norm(ex.storeCode) === norm(storeCode)
        );

        if (isDuplicate) duplicateCount++;
        validCount++;

        parsedRows.push({
          storeCode: storeCode || 'CH-UNKNOWN',
          address: address || 'Chưa cập nhật địa chỉ',
          googleMaps,
          type,
          isDuplicate,
        });
      });
    } else if (targetDataset === 'NOTE') {
      const colTitle = findCol(['tieude', 'title', 'ten', 'name']);
      const colContent = findCol(['noidung', 'content', 'ghichu', 'note', 'body']);
      const colTags = findCol(['thetags', 'tags', 'the', 'nhan']);
      const colColor = findCol(['mausac', 'color', 'mau']);
      const colPinned = findCol(['daghim', 'pinned', 'ghim']);

      const textNotesExisting = existingNotes.filter((n) => n.noteType !== 'checklist');

      rawRows.forEach((row) => {
        const title = sanitizeCellInput(colTitle ? row[colTitle] : '', 200);
        const content = sanitizeCellInput(colContent ? row[colContent] : '', 20000);
        const tagsRaw = sanitizeCellInput(colTags ? row[colTags] : '', 500);
        const colorRaw = sanitizeCellInput(colColor ? row[colColor] : 'amber', 30).toLowerCase() as QuickNoteColor;
        const pinnedRaw = norm(colPinned ? row[colPinned] : '');

        if (!title && !content) {
          invalidCount++;
          return;
        }

        const color: QuickNoteColor = VALID_NOTE_COLORS.has(colorRaw) ? colorRaw : 'amber';
        const pinned = pinnedRaw === 'co' || pinnedRaw === 'yes' || pinnedRaw === 'true' || pinnedRaw === '1';
        const tags = tagsRaw
          ? tagsRaw.split(/[,;]/).map((t) => t.trim()).filter(Boolean)
          : [];

        const isDuplicate = textNotesExisting.some((ex) => norm(ex.title) === norm(title || 'Ghi chú không tên'));
        if (isDuplicate) duplicateCount++;
        validCount++;

        parsedRows.push({
          title: title || 'Ghi chú không tên',
          content,
          tags,
          color,
          pinned,
          isDuplicate,
        });
      });
    } else if (targetDataset === 'TODO') {
      const colTitle = findCol(['tieude', 'title', 'ten', 'name']);
      const colChecklist = findCol(['danhsachviec', 'checklist', 'vieccanlam', 'noidung', 'content']);
      const colColor = findCol(['mausac', 'color', 'mau']);
      const colPinned = findCol(['daghim', 'pinned', 'ghim']);

      const todoNotesExisting = existingNotes.filter((n) => n.noteType === 'checklist');

      rawRows.forEach((row) => {
        const title = sanitizeCellInput(colTitle ? row[colTitle] : '', 200);
        const checklistContent = sanitizeCellInput(colChecklist ? row[colChecklist] : '', 20000);
        const colorRaw = sanitizeCellInput(colColor ? row[colColor] : 'blue', 30).toLowerCase() as QuickNoteColor;
        const pinnedRaw = norm(colPinned ? row[colPinned] : '');

        if (!title && !checklistContent) {
          invalidCount++;
          return;
        }

        const color: QuickNoteColor = VALID_NOTE_COLORS.has(colorRaw) ? colorRaw : 'blue';
        const pinned = pinnedRaw === 'co' || pinnedRaw === 'yes' || pinnedRaw === 'true' || pinnedRaw === '1';

        const isDuplicate = todoNotesExisting.some((ex) => norm(ex.title) === norm(title || 'Danh sách việc'));
        if (isDuplicate) duplicateCount++;
        validCount++;

        parsedRows.push({
          title: title || 'Danh sách việc',
          checklistContent,
          color,
          pinned,
          isDuplicate,
        });
      });
    }

    return {
      sheetName,
      targetDataset,
      totalRows: rawRows.length,
      validCount,
      invalidCount,
      duplicateCount,
      rows: parsedRows,
      errors,
    };
  }

  // Execute the import process according to duplicate strategy
  async executeImport(
    sheets: SheetPreview[],
    strategy: DuplicateStrategy
  ): Promise<{
    importedLinks: number;
    importedAccounts: number;
    importedStores: number;
    importedNotes: number;
    importedTodos: number;
  }> {
    const existingLinks = await idbGetAll<LinkItem>(STORES.LINKS);
    const existingAccounts = await idbGetAll<AccountItem>(STORES.ACCOUNTS);
    const existingStores = await idbGetAll<StoreItem>(STORES.STORES);
    const existingNotes = await noteService.getAllNotes().catch(() => []);

    let importedLinks = 0;
    let importedAccounts = 0;
    let importedStores = 0;
    let importedNotes = 0;
    let importedTodos = 0;

    const now = new Date().toISOString();

    for (const sheet of sheets) {
      if (sheet.targetDataset === 'IGNORE' || !sheet.rows || sheet.rows.length === 0) {
        continue;
      }

      if (sheet.targetDataset === 'LINK') {
        const linksToSave: LinkItem[] = [];

        for (const row of sheet.rows) {
          const existing = existingLinks.find(
            (l) => norm(l.hangMuc) === norm(row.hangMuc) || (row.link && norm(l.link) === norm(row.link))
          );

          if (existing) {
            if (strategy === 'skip') {
              continue;
            } else if (strategy === 'update') {
              existing.hangMuc = row.hangMuc;
              existing.link = row.link;
              existing.note = row.note || existing.note;
              existing.category = row.category || existing.category;
              existing.updatedAt = now;
              await idbPut(STORES.LINKS, existing);
              importedLinks++;
              continue;
            }
          }

          // Strategy is 'duplicate' or new record
          linksToSave.push({
            id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
            stt: row.stt,
            hangMuc: row.hangMuc,
            link: row.link,
            note: row.note,
            category: row.category,
            favorite: false,
            createdAt: now,
            updatedAt: now,
          });
          importedLinks++;
        }

        if (linksToSave.length > 0) {
          await idbBulkPut(STORES.LINKS, linksToSave);
        }
      } else if (sheet.targetDataset === 'ACCOUNT') {
        const accsToSave: AccountItem[] = [];

        for (const row of sheet.rows) {
          const existing = existingAccounts.find(
            (a) => norm(a.software) === norm(row.software) && norm(a.username) === norm(row.username)
          );

          const sealedPassword = row.password ? await sealSecret(row.password) : '';

          if (existing) {
            if (strategy === 'skip') {
              continue;
            } else if (strategy === 'update') {
              existing.software = row.software;
              existing.username = row.username;
              if (sealedPassword) existing.password = sealedPassword;
              if (row.link) existing.link = row.link;
              if (row.note) existing.note = row.note;
              existing.updatedAt = now;
              await idbPut(STORES.ACCOUNTS, existing);
              importedAccounts++;
              continue;
            }
          }

          accsToSave.push({
            id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
            stt: row.stt,
            software: row.software,
            username: row.username,
            password: sealedPassword,
            link: row.link,
            note: row.note,
            createdAt: now,
            updatedAt: now,
          });
          importedAccounts++;
        }

        if (accsToSave.length > 0) {
          await idbBulkPut(STORES.ACCOUNTS, accsToSave);
        }
      } else if (sheet.targetDataset === 'STORE') {
        const storesToSave: StoreItem[] = [];

        for (const row of sheet.rows) {
          const existing = existingStores.find(
            (s) => norm(s.storeCode) === norm(row.storeCode)
          );

          if (existing) {
            if (strategy === 'skip') {
              continue;
            } else if (strategy === 'update') {
              existing.address = row.address;
              if (row.googleMaps) existing.googleMaps = row.googleMaps;
              if (row.type) existing.type = row.type;
              existing.updatedAt = now;
              await idbPut(STORES.STORES, existing);
              importedStores++;
              continue;
            }
          }

          storesToSave.push({
            id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
            storeCode: row.storeCode,
            address: row.address,
            googleMaps: row.googleMaps,
            type: row.type,
            createdAt: now,
            updatedAt: now,
          });
          importedStores++;
        }

        if (storesToSave.length > 0) {
          await idbBulkPut(STORES.STORES, storesToSave);
        }
      } else if (sheet.targetDataset === 'NOTE' || sheet.targetDataset === 'TODO') {
        const isTodo = sheet.targetDataset === 'TODO';
        const notesToSave: QuickNoteItem[] = [];

        for (const row of sheet.rows) {
          const existing = existingNotes.find(
            (n) => (n.noteType === 'checklist') === isTodo && norm(n.title) === norm(row.title)
          );

          const htmlContent = isTodo
            ? '<p><br></p>'
            : row.content
            ? row.content
                .split(/\r?\n/)
                .map((line: string) => `<p>${escapeHtmlText(line) || '<br>'}</p>`)
                .join('')
            : '<p><br></p>';

          if (existing) {
            if (strategy === 'skip') {
              continue;
            } else if (strategy === 'update') {
              existing.title = row.title;
              if (isTodo) {
                existing.checklistContent = row.checklistContent || existing.checklistContent;
              } else {
                existing.content = htmlContent;
                if (Array.isArray(row.tags) && row.tags.length > 0) existing.tags = row.tags;
              }
              existing.color = row.color || existing.color;
              existing.pinned = Boolean(row.pinned);
              existing.updatedAt = now;
              await idbPut(STORES.NOTES, existing);
              if (isTodo) importedTodos++;
              else importedNotes++;
              continue;
            }
          }

          notesToSave.push({
            id:
              typeof crypto !== 'undefined' && crypto.randomUUID
                ? crypto.randomUUID()
                : `${isTodo ? 'todo' : 'note'}-${Date.now()}-${Math.random()}`,
            title: row.title,
            content: htmlContent,
            checklistContent: isTodo ? row.checklistContent || '' : '',
            noteType: isTodo ? 'checklist' : 'note',
            tags: isTodo ? [] : row.tags || [],
            color: row.color || (isTodo ? 'blue' : 'amber'),
            pinned: Boolean(row.pinned),
            createdAt: now,
            updatedAt: now,
          });
          if (isTodo) importedTodos++;
          else importedNotes++;
        }

        if (notesToSave.length > 0) {
          await idbBulkPut(STORES.NOTES, notesToSave);
        }
      }
    }

    if (importedNotes > 0 || importedTodos > 0) {
      try {
        const refreshedNotes = await idbGetAll<QuickNoteItem>(STORES.NOTES);
        noteService.saveLocalStorageNotesDirect(refreshedNotes);
        await useNoteStore.getState().loadNotes();
      } catch (_) {}
    }

    await dataService.logActivity(
      'import',
      'ALL',
      'import-excel',
      `Import Excel hoàn tất: ${importedLinks} links, ${importedAccounts} tài khoản, ${importedStores} cửa hàng, ${importedNotes} ghi chú, ${importedTodos} to-do`
    );

    return { importedLinks, importedAccounts, importedStores, importedNotes, importedTodos };
  }

  // ==================== EXPORT EXCEL (ENHANCED & PROFESSIONAL) ====================
  // Export single dataset to .xlsx with auto-fit columns and filters
  async exportDataset(dataset: 'LINK' | 'ACCOUNT' | 'STORE', options: { maskPasswords?: boolean } = {}): Promise<void> {
    const wb = XLSX.utils.book_new();

    if (dataset === 'LINK') {
      const items = await dataService.getLinks();
      const exportRows = items.map((item, idx) => ({
        STT: item.stt ?? idx + 1,
        'Hạng mục': shieldFormula(item.hangMuc),
        'Đường dẫn (Link)': shieldFormula(item.link || ''),
        'Danh mục': shieldFormula(item.category || 'Chung'),
        'Ghi chú': shieldFormula(item.note || ''),
        'Yêu thích': item.favorite ? 'Có' : 'Không',
        'Ngày tạo': item.createdAt ? new Date(item.createdAt).toLocaleDateString('vi-VN') : '',
      }));
      const ws = XLSX.utils.json_to_sheet(exportRows);
      applyWorksheetStyles(ws, exportRows, {
        STT: { min: 8, max: 10 },
        'Hạng mục': { min: 28, max: 45 },
        'Đường dẫn (Link)': { min: 35, max: 70 },
        'Danh mục': { min: 16, max: 25 },
        'Ghi chú': { min: 25, max: 50 },
        'Yêu thích': { min: 12, max: 16 },
        'Ngày tạo': { min: 14, max: 18 },
      });
      XLSX.utils.book_append_sheet(wb, ws, 'LINK');
      XLSX.writeFile(wb, `FM_Workspace_Links_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } else if (dataset === 'ACCOUNT') {
      const maskPasswords = options.maskPasswords ?? DEFAULT_MASK_PASSWORDS;
      const items = await dataService.getAccounts();
      const exportRows = items.map((item, idx) => ({
        STT: item.stt ?? idx + 1,
        'Phần mềm': shieldFormula(item.software),
        'Tên đăng nhập': shieldFormula(item.username),
        'Mật khẩu': shieldFormula(maskPasswords ? '••••••••' : (item.password || '')),
        'Đường dẫn': shieldFormula(item.link || ''),
        'Ghi chú': shieldFormula(item.note || ''),
      }));
      const ws = XLSX.utils.json_to_sheet(exportRows);
      applyWorksheetStyles(ws, exportRows, {
        STT: { min: 8, max: 10 },
        'Phần mềm': { min: 24, max: 40 },
        'Tên đăng nhập': { min: 22, max: 35 },
        'Mật khẩu': { min: 18, max: 30 },
        'Đường dẫn': { min: 32, max: 65 },
        'Ghi chú': { min: 25, max: 50 },
      });
      XLSX.utils.book_append_sheet(wb, ws, 'ACCOUNT');
      XLSX.writeFile(wb, `FM_Workspace_Accounts_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } else if (dataset === 'STORE') {
      const items = await dataService.getStores();
      const exportRows = items.map((item, idx) => ({
        STT: idx + 1,
        'Mã cửa hàng': shieldFormula(item.storeCode),
        'Địa chỉ': shieldFormula(item.address),
        'Google Maps': shieldFormula(item.googleMaps || ''),
        'Loại cửa hàng': shieldFormula(item.type || 'Standard'),
      }));
      const ws = XLSX.utils.json_to_sheet(exportRows);
      applyWorksheetStyles(ws, exportRows, {
        STT: { min: 8, max: 10 },
        'Mã cửa hàng': { min: 15, max: 20 },
        'Địa chỉ': { min: 38, max: 70 },
        'Google Maps': { min: 32, max: 65 },
        'Loại cửa hàng': { min: 18, max: 25 },
      });
      XLSX.utils.book_append_sheet(wb, ws, 'DS CH');
      XLSX.writeFile(wb, `FM_Workspace_Stores_${new Date().toISOString().slice(0, 10)}.xlsx`);
    }

    await dataService.logActivity('export', dataset, 'export-single', `Xuất Excel tập dữ liệu: ${dataset}`);
  }

  // Download empty template file for offline data entry
  downloadTemplate(): void {
    const wb = XLSX.utils.book_new();

    const sampleLinks = [
      { 'Hạng mục': 'Hệ thống Bravo', 'Đường dẫn (Link)': 'https://bravo.farmersmarket.vn', 'Danh mục': 'ERP & Kế toán', 'Ghi chú': 'Hệ thống ERP nhập chứng từ' },
      { 'Hạng mục': 'Báo cáo Thu Mua', 'Đường dẫn (Link)': 'https://docs.google.com/spreadsheets/...', 'Danh mục': 'Báo cáo', 'Ghi chú': 'File theo dõi tiến độ' },
    ];
    const wsLinks = XLSX.utils.json_to_sheet(sampleLinks);
    wsLinks['!cols'] = [{ wch: 30 }, { wch: 45 }, { wch: 20 }, { wch: 35 }];
    XLSX.utils.book_append_sheet(wb, wsLinks, 'LINK');

    const sampleAccounts = [
      { 'Phần mềm': 'Bravo ERP', 'Tên đăng nhập': 'thumua01', 'Mật khẩu': 'Bravo@2026', 'Đường dẫn': 'https://bravo.farmersmarket.vn', 'Ghi chú': 'Tài khoản duyệt PO' },
    ];
    const wsAccs = XLSX.utils.json_to_sheet(sampleAccounts);
    wsAccs['!cols'] = [{ wch: 25 }, { wch: 25 }, { wch: 20 }, { wch: 40 }, { wch: 30 }];
    XLSX.utils.book_append_sheet(wb, wsAccs, 'ACCOUNT');

    const sampleStores = [
      { 'Mã cửa hàng': 'FM01', 'Địa chỉ': '496 Nguyễn Thị Minh Khai, P.2, Q.3', 'Google Maps': 'https://maps.google.com/?q=...', 'Loại cửa hàng': 'Standard' },
      { 'Mã cửa hàng': 'FM02', 'Địa chỉ': '218 Hai Bà Trưng, P.Tân Định, Q.1', 'Google Maps': 'https://maps.google.com/?q=...', 'Loại cửa hàng': 'Standard' },
    ];
    const wsStores = XLSX.utils.json_to_sheet(sampleStores);
    wsStores['!cols'] = [{ wch: 15 }, { wch: 45 }, { wch: 40 }, { wch: 20 }];
    XLSX.utils.book_append_sheet(wb, wsStores, 'DS CH');

    XLSX.writeFile(wb, 'FM_WORKSPACE_TEMPLATE_MAU.xlsx');
  }

  // Export full workspace to a multi-sheet workbook with Cover Summary + auto-fit columns
  async exportFullWorkspace(options: { maskPasswords?: boolean } = {}): Promise<void> {
    const wb = XLSX.utils.book_new();

    const [links, accounts, stores, allNotes] = await Promise.all([
      dataService.getLinks(),
      dataService.getAccounts(),
      dataService.getStores(),
      noteService.getAllNotes().catch(() => []),
    ]);

    const textNotes = allNotes.filter((n) => n.noteType !== 'checklist');
    const todoNotes = allNotes.filter((n) => n.noteType === 'checklist');

    const exportDateStr = new Date().toLocaleDateString('vi-VN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });

    // Sheet 1: TỔNG QUAN (Executive Summary & Index)
    const summaryRows = [
      {
        'DANH MỤC HỆ THỐNG': 'HỆ THỐNG TRỢ LÝ THU MUA - FARMERS MARKET',
        'THÔNG SỐ / SỐ LƯỢNG': 'PHIÊN BẢN CHÍNH THỨC',
        'CHI TIẾT & HƯỚNG DẪN': 'Báo cáo trích xuất tự động từ Workspace cá nhân',
      },
      {
        'DANH MỤC HỆ THỐNG': 'Thời gian trích xuất dữ liệu',
        'THÔNG SỐ / SỐ LƯỢNG': exportDateStr,
        'CHI TIẾT & HƯỚNG DẪN': 'Thời gian xuất file trên hệ thống máy tính người dùng',
      },
      {
        'DANH MỤC HỆ THỐNG': 'Giao diện & Kiến trúc',
        'THÔNG SỐ / SỐ LƯỢNG': 'FM Workspace OS v2.0',
        'CHI TIẾT & HƯỚNG DẪN': 'Lưu trữ IndexedDB cục bộ, bảo mật đa tầng, không lưu cloud',
      },
      {
        'DANH MỤC HỆ THỐNG': '',
        'THÔNG SỐ / SỐ LƯỢNG': '',
        'CHI TIẾT & HƯỚNG DẪN': '',
      },
      {
        'DANH MỤC HỆ THỐNG': 'PHÂN HỆ 1: LỐI TẮT LIÊN KẾT (Sheet: LINK)',
        'THÔNG SỐ / SỐ LƯỢNG': `${links.length} liên kết`,
        'CHI TIẾT & HƯỚNG DẪN': 'Danh mục links Bravo, ERP, Báo cáo, Drive, Portal, Form mẫu',
      },
      {
        'DANH MỤC HỆ THỐNG': 'PHÂN HỆ 2: KÉT BẢO MẬT TÀI KHOẢN (Sheet: ACCOUNT)',
        'THÔNG SỐ / SỐ LƯỢNG': `${accounts.length} tài khoản`,
        'CHI TIẾT & HƯỚNG DẪN': 'Thông tin tài khoản phần mềm tác nghiệp (SAP, POS, Bravo, Portal...)',
      },
      {
        'DANH MỤC HỆ THỐNG': 'PHÂN HỆ 3: DANH MỤC CỬA HÀNG (Sheet: DS CH)',
        'THÔNG SỐ / SỐ LƯỢNG': `${stores.length} chi nhánh`,
        'CHI TIẾT & HƯỚNG DẪN': 'Tra cứu mã chi nhánh FM, địa chỉ thực tế và vị trí Google Maps',
      },
      {
        'DANH MỤC HỆ THỐNG': 'PHÂN HỆ 4: GHI CHÚ CÁ NHÂN (Sheet: GHI CHÚ)',
        'THÔNG SỐ / SỐ LƯỢNG': `${textNotes.length} ghi chú`,
        'CHI TIẾT & HƯỚNG DẪN': 'Nội dung ghi chép nhanh, màu sắc, ghim và thẻ phân loại',
      },
      {
        'DANH MỤC HỆ THỐNG': 'PHÂN HỆ 5: DANH SÁCH VIỆC CẦN LÀM (Sheet: VIỆC CẦN LÀM)',
        'THÔNG SỐ / SỐ LƯỢNG': `${todoNotes.length} danh sách to-do`,
        'CHI TIẾT & HƯỚNG DẪN': 'Các đầu việc to-do checklist, nhắc nhở và tiến độ thực hiện',
      },
      {
        'DANH MỤC HỆ THỐNG': '',
        'THÔNG SỐ / SỐ LƯỢNG': '',
        'CHI TIẾT & HƯỚNG DẪN': '',
      },
      {
        'DANH MỤC HỆ THỐNG': 'HƯỚNG DẪN SỬ DỤNG VÀ THAO TÁC',
        'THÔNG SỐ / SỐ LƯỢNG': '',
        'CHI TIẾT & HƯỚNG DẪN': '',
      },
      {
        'DANH MỤC HỆ THỐNG': '1. Xem chi tiết các sheet',
        'THÔNG SỐ / SỐ LƯỢNG': 'Nhấp vào các Tab phía dưới',
        'CHI TIẾT & HƯỚNG DẪN': 'Xem từng bảng tương ứng: [LINK] - [ACCOUNT] - [DS CH] - [GHI CHÚ] - [VIỆC CẦN LÀM]',
      },
      {
        'DANH MỤC HỆ THỐNG': '2. Bộ lọc thông minh',
        'THÔNG SỐ / SỐ LƯỢNG': 'AutoFilter bật sẵn',
        'CHI TIẾT & HƯỚNG DẪN': 'Dòng tiêu đề đã có sẵn nút mũi tên để lọc và sắp xếp theo ý muốn',
      },
      {
        'DANH MỤC HỆ THỐNG': '3. Căn chỉnh độ rộng ô',
        'THÔNG SỐ / SỐ LƯỢNG': 'Đã tự động căn đều (Auto-fit)',
        'CHI TIẾT & HƯỚNG DẪN': 'Các cột đã được tính toán chiều rộng chuẩn, không bị che chữ hay lỗi ###',
      },
      {
        'DANH MỤC HỆ THỐNG': '4. Tương thích Import ngược',
        'THÔNG SỐ / SỐ LƯỢNG': '100% Hoàn hảo',
        'CHI TIẾT & HƯỚNG DẪN': 'File này có thể tải lên lại vào app tại mục [Excel Hub] bất cứ lúc nào',
      },
    ];
    const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
    applyWorksheetStyles(wsSummary, summaryRows, {
      'DANH MỤC HỆ THỐNG': { min: 42, max: 50 },
      'THÔNG SỐ / SỐ LƯỢNG': { min: 28, max: 35 },
      'CHI TIẾT & HƯỚNG DẪN': { min: 60, max: 80 },
    });
    XLSX.utils.book_append_sheet(wb, wsSummary, 'TỔNG QUAN');

    // Sheet 2: LINK
    const linkRows = links.map((item, idx) => ({
      STT: item.stt ?? idx + 1,
      'Hạng mục': shieldFormula(item.hangMuc),
      'Đường dẫn (Link)': shieldFormula(item.link || ''),
      'Danh mục': shieldFormula(item.category || 'Chung'),
      'Ghi chú': shieldFormula(item.note || ''),
      'Yêu thích': item.favorite ? 'Có' : 'Không',
      'Ngày tạo': item.createdAt ? new Date(item.createdAt).toLocaleDateString('vi-VN') : '',
    }));
    const wsLinks = XLSX.utils.json_to_sheet(linkRows);
    applyWorksheetStyles(wsLinks, linkRows, {
      STT: { min: 8, max: 10 },
      'Hạng mục': { min: 28, max: 45 },
      'Đường dẫn (Link)': { min: 35, max: 70 },
      'Danh mục': { min: 16, max: 25 },
      'Ghi chú': { min: 25, max: 50 },
      'Yêu thích': { min: 12, max: 16 },
      'Ngày tạo': { min: 14, max: 18 },
    });
    XLSX.utils.book_append_sheet(wb, wsLinks, 'LINK');

    // Sheet 3: ACCOUNT
    const maskPasswords = options.maskPasswords ?? DEFAULT_MASK_PASSWORDS;
    const accRows = accounts.map((item, idx) => ({
      STT: item.stt ?? idx + 1,
      'Phần mềm': shieldFormula(item.software),
      'Tên đăng nhập': shieldFormula(item.username),
      'Mật khẩu': shieldFormula(maskPasswords ? '••••••••' : (item.password || '')),
      'Đường dẫn': shieldFormula(item.link || ''),
      'Ghi chú': shieldFormula(item.note || ''),
    }));
    const wsAccs = XLSX.utils.json_to_sheet(accRows);
    applyWorksheetStyles(wsAccs, accRows, {
      STT: { min: 8, max: 10 },
      'Phần mềm': { min: 24, max: 40 },
      'Tên đăng nhập': { min: 22, max: 35 },
      'Mật khẩu': { min: 18, max: 30 },
      'Đường dẫn': { min: 32, max: 65 },
      'Ghi chú': { min: 25, max: 50 },
    });
    XLSX.utils.book_append_sheet(wb, wsAccs, 'ACCOUNT');

    // Sheet 4: DS CH
    const storeRows = stores.map((item, idx) => ({
      STT: idx + 1,
      'Mã cửa hàng': shieldFormula(item.storeCode),
      'Địa chỉ': shieldFormula(item.address),
      'Google Maps': shieldFormula(item.googleMaps || ''),
      'Loại cửa hàng': shieldFormula(item.type || 'Standard'),
    }));
    const wsStores = XLSX.utils.json_to_sheet(storeRows);
    applyWorksheetStyles(wsStores, storeRows, {
      STT: { min: 8, max: 10 },
      'Mã cửa hàng': { min: 15, max: 20 },
      'Địa chỉ': { min: 38, max: 70 },
      'Google Maps': { min: 32, max: 65 },
      'Loại cửa hàng': { min: 18, max: 25 },
    });
    XLSX.utils.book_append_sheet(wb, wsStores, 'DS CH');

    // Sheet 5: GHI CHÚ
    const noteRows = textNotes.map((item, idx) => ({
      STT: idx + 1,
      'Tiêu đề': shieldFormula(item.title || 'Ghi chú không tên'),
      'Nội dung': shieldFormula(formatNotePlainContentForExcel(item)),
      'Thẻ (Tags)': shieldFormula(item.tags?.join(', ') || ''),
      'Màu sắc': shieldFormula(item.color || 'amber'),
      'Đã ghim': item.pinned ? 'Có' : 'Không',
      'Ngày tạo': item.createdAt ? new Date(item.createdAt).toLocaleDateString('vi-VN') : '',
      'Ngày cập nhật': item.updatedAt ? new Date(item.updatedAt).toLocaleDateString('vi-VN') : '',
    }));
    const wsNotes = XLSX.utils.json_to_sheet(noteRows);
    applyWorksheetStyles(wsNotes, noteRows, {
      STT: { min: 8, max: 10 },
      'Tiêu đề': { min: 25, max: 40 },
      'Nội dung': { min: 40, max: 80 },
      'Thẻ (Tags)': { min: 15, max: 30 },
      'Màu sắc': { min: 12, max: 18 },
      'Đã ghim': { min: 10, max: 15 },
      'Ngày tạo': { min: 14, max: 18 },
      'Ngày cập nhật': { min: 14, max: 18 },
    });
    XLSX.utils.book_append_sheet(wb, wsNotes, 'GHI CHÚ');

    // Sheet 6: VIỆC CẦN LÀM (TO-DO)
    const todoRows = todoNotes.map((item, idx) => ({
      STT: idx + 1,
      'Tiêu đề': shieldFormula(item.title || 'Danh sách việc'),
      'Danh sách việc (Checklist)': shieldFormula(item.checklistContent || ''),
      'Nhắc nhở': shieldFormula(item.reminderAt ? new Date(item.reminderAt).toLocaleString('vi-VN') : ''),
      'Màu sắc': shieldFormula(item.color || 'blue'),
      'Đã ghim': item.pinned ? 'Có' : 'Không',
      'Ngày tạo': item.createdAt ? new Date(item.createdAt).toLocaleDateString('vi-VN') : '',
      'Ngày cập nhật': item.updatedAt ? new Date(item.updatedAt).toLocaleDateString('vi-VN') : '',
    }));
    const wsTodos = XLSX.utils.json_to_sheet(todoRows);
    applyWorksheetStyles(wsTodos, todoRows, {
      STT: { min: 8, max: 10 },
      'Tiêu đề': { min: 25, max: 40 },
      'Danh sách việc (Checklist)': { min: 40, max: 80 },
      'Nhắc nhở': { min: 20, max: 30 },
      'Màu sắc': { min: 12, max: 18 },
      'Đã ghim': { min: 10, max: 15 },
      'Ngày tạo': { min: 14, max: 18 },
      'Ngày cập nhật': { min: 14, max: 18 },
    });
    XLSX.utils.book_append_sheet(wb, wsTodos, 'VIỆC CẦN LÀM');

    const fileName = `FM_WORKSPACE_BACKUP_${new Date().toISOString().slice(0, 10)}.xlsx`;
    XLSX.writeFile(wb, fileName);

    await dataService.logActivity(
      'export',
      'ALL',
      'export-all',
      'Xuất toàn bộ Workspace ra file Excel đa sheet chuyên nghiệp'
    );
  }
}

export const excelService = new ExcelService();
