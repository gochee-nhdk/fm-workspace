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

export const FONT_FAMILIES = [
  { label: 'SF Pro Display (Apple)', value: '"SF Pro Display", "SF Pro Text", "SF Pro", -apple-system, BlinkMacSystemFont, sans-serif' },
  { label: 'SF Pro Text (Gọn nhẹ)', value: '"SF Pro Text", "SF Pro", -apple-system, BlinkMacSystemFont, sans-serif' },
  { label: 'New York (Serif)', value: '"New York", Georgia, Cambria, "Times New Roman", serif' },
  { label: 'SF Mono (Mã lệnh)', value: '"SF Mono", ui-monospace, Menlo, Monaco, Consolas, monospace' },
  { label: 'Chữ viết tay (Script)', value: '"Snell Roundhand", "Segoe Script", "Brush Script MT", cursive' },
];
