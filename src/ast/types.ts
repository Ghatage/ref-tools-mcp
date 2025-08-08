/**
 * @fileoverview Type definitions for AST-based documentation parsing
 */

export interface ASTDocumentChunk {
  content: string;
  type: 'code' | 'explanation' | 'example' | 'api-reference' | 'mixed';
  language?: string;
  metadata: {
    startLine: number;
    endLine: number;
    complexity: 'simple' | 'intermediate' | 'advanced';
    codeBlocks: CodeBlock[];
    hasExecutableCode: boolean;
  };
}

export interface CodeBlock {
  content: string;
  language: string;
  startLine: number;
  endLine: number;
  isExecutable: boolean;
  containsImports: boolean;
  containsExports: boolean;
  functionNames: string[];
  classNames: string[];
  complexity: 'simple' | 'intermediate' | 'advanced';
}

export interface DocumentationSection {
  title: string;
  content: string;
  type: 'heading' | 'paragraph' | 'code' | 'list' | 'table';
  level?: number; // For headings
  codeBlocks: CodeBlock[];
}

export interface ASTParsingResult {
  chunks: ASTDocumentChunk[];
  detectedLanguages: string[];
  codeToTextRatio: number;
  totalCodeBlocks: number;
  hasApiReference: boolean;
}