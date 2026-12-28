export interface ReaderOptions {
  width: number;
  height: number;
  fontFamily?: string;
  fontSize: number;
  fontWeight?: number;
  lineHeight?: number;
  pGap?: number;
  pIndent?: number;
  title?: string;
  titleSize?: number;
  titleHeight?: number;
  titleWeight?: number;
  titleGap?: number;
}
export interface LineData {
  isTitle: boolean;
  center: boolean;
  pFirst: boolean;
  pLast: boolean;
  pIndex: number;
  lineIndex: number;
  textIndex: number;
  text: string;
}
export type ReaderResult = LineData[][];
