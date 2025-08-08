/**
 * @fileoverview Language detection utilities for code blocks and content analysis
 */

import Parser from 'tree-sitter';

// Language parsers (mirrored from Claude Context)
const JavaScript = require('tree-sitter-javascript');
const TypeScript = require('tree-sitter-typescript').typescript;
const Python = require('tree-sitter-python');
const Java = require('tree-sitter-java');
const Cpp = require('tree-sitter-cpp');
const Go = require('tree-sitter-go');
const Rust = require('tree-sitter-rust');

// Language configuration mapping
const LANGUAGE_CONFIG: Record<string, { parser: any; extensions: string[]; keywords: string[] }> = {
  javascript: { 
    parser: JavaScript, 
    extensions: ['.js', '.mjs', '.jsx'], 
    keywords: ['function', 'const', 'let', 'var', 'class', 'import', 'export', 'async', 'await']
  },
  typescript: { 
    parser: TypeScript, 
    extensions: ['.ts', '.tsx', '.d.ts'], 
    keywords: ['interface', 'type', 'enum', 'namespace', 'declare', 'abstract', 'implements']
  },
  python: { 
    parser: Python, 
    extensions: ['.py', '.pyw', '.pyi'], 
    keywords: ['def', 'class', 'import', 'from', 'async def', '__init__', 'self']
  },
  java: { 
    parser: Java, 
    extensions: ['.java'], 
    keywords: ['public', 'private', 'protected', 'class', 'interface', 'extends', 'implements', 'package']
  },
  cpp: { 
    parser: Cpp, 
    extensions: ['.cpp', '.cc', '.cxx', '.c', '.h', '.hpp'], 
    keywords: ['#include', 'namespace', 'class', 'struct', 'template', 'typename', 'std::']
  },
  go: { 
    parser: Go, 
    extensions: ['.go'], 
    keywords: ['func', 'package', 'import', 'type', 'struct', 'interface', 'var', 'const']
  },
  rust: { 
    parser: Rust, 
    extensions: ['.rs'], 
    keywords: ['fn', 'struct', 'enum', 'impl', 'trait', 'use', 'mod', 'pub', 'let', 'mut']
  }
};

export class LanguageDetector {
  private parsers: Map<string, Parser> = new Map();

  constructor() {
    // Initialize parsers for each language
    for (const [lang, config] of Object.entries(LANGUAGE_CONFIG)) {
      const parser = new Parser();
      try {
        parser.setLanguage(config.parser);
        this.parsers.set(lang, parser);
      } catch (error) {
        console.warn(`Failed to initialize parser for ${lang}:`, error);
      }
    }
  }

  /**
   * Detect programming language from code content
   */
  detectLanguage(code: string, hints?: { extension?: string; language?: string }): string | null {
    // First check explicit hints
    if (hints?.language) {
      const normalizedLang = this.normalizeLanguageName(hints.language);
      if (this.isLanguageSupported(normalizedLang)) {
        return normalizedLang;
      }
    }

    // Check file extension
    if (hints?.extension) {
      const langByExtension = this.detectByExtension(hints.extension);
      if (langByExtension) {
        return langByExtension;
      }
    }

    // Detect by keywords and syntax patterns
    return this.detectByKeywords(code);
  }

  /**
   * Extract all code blocks from markdown content
   */
  extractCodeBlocks(markdownContent: string): Array<{ content: string; language: string; startLine: number; endLine: number }> {
    const codeBlocks: Array<{ content: string; language: string; startLine: number; endLine: number }> = [];
    const lines = markdownContent.split('\n');
    
    let inCodeBlock = false;
    let currentBlock = '';
    let currentLanguage = '';
    let blockStartLine = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] || '';
      
      // Check for fenced code block start
      const fenceMatch = line.match(/^```(\w+)?/);
      if (fenceMatch && !inCodeBlock) {
        inCodeBlock = true;
        currentLanguage = fenceMatch[1] || '';
        blockStartLine = i + 1;
        currentBlock = '';
        continue;
      }
      
      // Check for fenced code block end
      if (line.match(/^```/) && inCodeBlock) {
        if (currentBlock.trim()) {
          const detectedLang = this.detectLanguage(currentBlock, { language: currentLanguage });
          codeBlocks.push({
            content: currentBlock,
            language: detectedLang || currentLanguage || 'text',
            startLine: blockStartLine,
            endLine: i
          });
        }
        inCodeBlock = false;
        currentBlock = '';
        continue;
      }
      
      // Check for indented code blocks (4+ spaces)
      if (!inCodeBlock && line.match(/^    \S/)) {
        // Start of indented code block
        const codeContent = line.substring(4);
        let blockContent = codeContent;
        let endLine = i;
        
        // Collect consecutive indented lines
        for (let j = i + 1; j < lines.length; j++) {
          const jLine = lines[j] || '';
          if (jLine.match(/^    /) || jLine.trim() === '') {
            blockContent += '\n' + (jLine.length > 4 ? jLine.substring(4) : '');
            endLine = j;
          } else {
            break;
          }
        }
        
        if (blockContent.trim()) {
          const detectedLang = this.detectLanguage(blockContent);
          codeBlocks.push({
            content: blockContent,
            language: detectedLang || 'text',
            startLine: i + 1,
            endLine: endLine + 1
          });
        }
        
        i = endLine; // Skip the processed lines
        continue;
      }
      
      // Accumulate content in fenced code block
      if (inCodeBlock) {
        currentBlock += (currentBlock ? '\n' : '') + line;
      }
    }

    return codeBlocks;
  }

  /**
   * Check if a language is supported by AST parsing
   */
  isLanguageSupported(language: string): boolean {
    const normalizedLang = this.normalizeLanguageName(language);
    return this.parsers.has(normalizedLang);
  }

  /**
   * Get parser for a specific language
   */
  getParser(language: string): Parser | null {
    const normalizedLang = this.normalizeLanguageName(language);
    return this.parsers.get(normalizedLang) || null;
  }

  /**
   * Normalize language names to standard format
   */
  private normalizeLanguageName(language: string): string {
    const lang = language.toLowerCase();
    const mappings: Record<string, string> = {
      'js': 'javascript',
      'ts': 'typescript',
      'py': 'python',
      'cpp': 'cpp',
      'c++': 'cpp',
      'c': 'cpp',
      'rs': 'rust',
      'golang': 'go'
    };
    return mappings[lang] || lang;
  }

  /**
   * Detect language by file extension
   */
  private detectByExtension(extension: string): string | null {
    for (const [lang, config] of Object.entries(LANGUAGE_CONFIG)) {
      if (config.extensions.includes(extension)) {
        return lang;
      }
    }
    return null;
  }

  /**
   * Detect language by analyzing keywords and syntax patterns
   */
  private detectByKeywords(code: string): string | null {
    const scores: Record<string, number> = {};
    const codeLines = code.split('\n').slice(0, 20); // Analyze first 20 lines
    const codeText = codeLines.join(' ').toLowerCase();

    // Score each language based on keyword presence
    for (const [lang, config] of Object.entries(LANGUAGE_CONFIG)) {
      scores[lang] = 0;
      
      for (const keyword of config.keywords) {
        const regex = new RegExp(`\\b${keyword.toLowerCase()}\\b`, 'g');
        const matches = codeText.match(regex);
        if (matches) {
          scores[lang] += matches.length;
        }
      }
    }

    // Additional pattern-based detection
    if (code.includes('def ') && code.includes(':')) scores.python = (scores.python || 0) + 3;
    if (code.includes('function(') || code.includes('=>')) scores.javascript = (scores.javascript || 0) + 3;
    if (code.includes('interface ') || code.includes(': string')) scores.typescript = (scores.typescript || 0) + 3;
    if (code.includes('public class') || code.includes('import java.')) scores.java = (scores.java || 0) + 3;
    if (code.includes('#include') || code.includes('std::')) scores.cpp = (scores.cpp || 0) + 3;
    if (code.includes('func ') && code.includes('package ')) scores.go = (scores.go || 0) + 3;
    if (code.includes('fn ') && code.includes('let ')) scores.rust = (scores.rust || 0) + 3;

    // Find language with highest score
    const maxScore = Math.max(...Object.values(scores));
    if (maxScore === 0) return null;

    const detectedLang = Object.keys(scores).find(lang => scores[lang] === maxScore);
    return detectedLang || null;
  }
}