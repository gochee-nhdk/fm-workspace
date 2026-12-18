export type AnnotationTool =
  | 'select'
  | 'pen'
  | 'highlighter'
  | 'rect'
  | 'arrow'
  | 'text'
  | 'eraser'
  | 'crop';

export type ShapeVariant = 'rect' | 'roundRect' | 'circle' | 'ellipse' | 'triangle' | 'star';

export interface Point {
  x: number;
  y: number;
}

export interface BaseAnnotation {
  id: string;
  type: AnnotationTool;
  color: string;
  strokeWidth: number;
}

export interface PathAnnotation extends BaseAnnotation {
  type: 'pen' | 'highlighter';
  points: Point[];
}

export interface ShapeAnnotation extends BaseAnnotation {
  type: 'rect' | 'arrow';
  shapeVariant?: ShapeVariant;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

export interface TextEffects {
  shadowEnabled?: boolean;
  shadowColor?: string;
  shadowBlur?: number;
  shadowOffset?: number;
  shadowAngle?: number;
  strokeEnabled?: boolean;
  strokeColor?: string;
  strokeWidth?: number;
  blurEnabled?: boolean;
  blurRadius?: number;
}

export interface TextAnnotation extends BaseAnnotation {
  type: 'text';
  x: number;
  y: number;
  width?: number;
  text: string;
  fontSize: number;
  fontFamily: string;
  textAlign?: 'left' | 'center' | 'right';
  isBold?: boolean;
  isItalic?: boolean;
  effects?: TextEffects;
}

export type Annotation = PathAnnotation | ShapeAnnotation | TextAnnotation;

export interface ImageEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  image: {
    id?: string;
    url: string;
    name?: string;
    size?: number;
  };
  onSave: (editedDataUrl: string, name: string, size: number) => Promise<void> | void;
}

export const PRESET_COLORS = [
  { name: 'Đỏ Apple', hex: '#EF4444' },
  { name: 'Cam Amber', hex: '#F59E0B' },
  { name: 'Vàng rực', hex: '#EAB308' },
  { name: 'Xanh lá', hex: '#10B981' },
  { name: 'Xanh dương', hex: '#0071E3' },
  { name: 'Tím mộng mơ', hex: '#8B5CF6' },
  { name: 'Hồng sen', hex: '#EC4899' },
  { name: 'Trắng tinh khiết', hex: '#FFFFFF' },
  { name: 'Đen than chì', hex: '#1F2937' },
];

export interface FontFamilyOption {
  label: string;
  category: string;
  value: string;
}

export const FONT_FAMILIES: FontFamilyOption[] = [
  {
    label: 'SF Pro',
    category: 'Hệ thống',
    value: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Be Vietnam Pro", sans-serif',
  },
  {
    label: 'Be Vietnam Pro',
    category: 'Việt hóa',
    value: '"Be Vietnam Pro", -apple-system, BlinkMacSystemFont, sans-serif',
  },
  {
    label: 'Inter',
    category: 'Tối giản',
    value: '"Inter", "Be Vietnam Pro", -apple-system, sans-serif',
  },
  {
    label: 'Plus Jakarta Sans',
    category: 'Hiện đại',
    value: '"Plus Jakarta Sans", "Be Vietnam Pro", sans-serif',
  },
  {
    label: 'Montserrat',
    category: 'Tiêu đề',
    value: '"Montserrat", "Be Vietnam Pro", sans-serif',
  },
  {
    label: 'Oswald',
    category: 'Poster',
    value: '"Oswald", "Be Vietnam Pro", sans-serif',
  },
  {
    label: 'Playfair Display',
    category: 'Sang trọng',
    value: '"Playfair Display", Georgia, serif',
  },
  {
    label: 'Lora',
    category: 'Serif',
    value: '"Lora", Georgia, serif',
  },
  {
    label: 'Merriweather',
    category: 'Báo chí',
    value: '"Merriweather", Georgia, serif',
  },
  {
    label: 'Dancing Script',
    category: 'Viết tay',
    value: '"Dancing Script", cursive',
  },
  {
    label: 'Pacifico',
    category: 'Cọ viết',
    value: '"Pacifico", cursive',
  },
  {
    label: 'JetBrains Mono',
    category: 'Mono',
    value: '"JetBrains Mono", "SF Mono", Menlo, monospace',
  },
];
