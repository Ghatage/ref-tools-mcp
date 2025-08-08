/**
 * @fileoverview AST-based documentation parser for intelligent code content analysis
 * Adapted from Claude Context's AST splitter with documentation-specific enhancements
 */

import Parser from 'tree-sitter';
import { LanguageDetector } from './language-detector';
import type { ASTDocumentChunk, CodeBlock, DocumentationSection, ASTParsingResult } from './types';

// Node types that represent important code constructs for documentation
const IMPORTANT_NODE_TYPES = {
  javascript: ['function_declaration', 'arrow_function', 'class_declaration', 'method_definition', 'export_statement', 'import_statement'],
  typescript: ['function_declaration', 'arrow_function', 'class_declaration', 'method_definition', 'export_statement', 'import_statement', 'interface_declaration', 'type_alias_declaration'],
  python: ['function_definition', 'class_definition', 'decorated_definition', 'async_function_definition', 'import_statement', 'import_from_statement'],
  java: ['method_declaration', 'class_declaration', 'interface_declaration', 'constructor_declaration', 'import_declaration'],
  cpp: ['function_definition', 'class_specifier', 'namespace_definition', 'declaration', 'preprocessing_directive'],
  go: ['function_declaration', 'method_declaration', 'type_declaration', 'var_declaration', 'const_declaration', 'import_declaration'],
  rust: ['function_item', 'impl_item', 'struct_item', 'enum_item', 'trait_item', 'mod_item', 'use_declaration']
};

export class DocumentationASTParser {
  private languageDetector: LanguageDetector;
  private chunkSizeLimit: number = 2500;
  private complexityThreshold = {
    simple: 100,      // Lines of code
    intermediate: 300
  };

  constructor(chunkSizeLimit?: number) {
    this.languageDetector = new LanguageDetector();
    if (chunkSizeLimit) {
      this.chunkSizeLimit = chunkSizeLimit;
    }
  }

  /**
   * Parse documentation content and extract intelligent chunks
   */
  async parseDocumentation(content: string, _url: string): Promise<ASTParsingResult> {
    // Extract code blocks from markdown
    const codeBlocks = this.languageDetector.extractCodeBlocks(content);
    
    // Analyze each code block with AST
    const analyzedCodeBlocks = await Promise.all(
      codeBlocks.map(block => this.analyzeCodeBlock(block))
    );

    // Create document sections
    const sections = this.createDocumentSections(content, analyzedCodeBlocks);
    
    // Generate intelligent chunks
    const chunks = this.generateIntelligentChunks(sections, content);

    // Calculate metadata
    const detectedLanguages = [...new Set(analyzedCodeBlocks.map(block => block.language))];
    const totalLines = content.split('\n').length;
    const codeLines = analyzedCodeBlocks.reduce((sum, block) => sum + block.content.split('\n').length, 0);
    
    return {
      chunks,
      detectedLanguages,
      codeToTextRatio: totalLines > 0 ? codeLines / totalLines : 0,
      totalCodeBlocks: analyzedCodeBlocks.length,
      hasApiReference: this.hasApiReferencePatterns(content)
    };
  }

  /**
   * Analyze a single code block using AST
   */
  private async analyzeCodeBlock(codeBlock: { content: string; language: string; startLine: number; endLine: number }): Promise<CodeBlock> {
    const parser = this.languageDetector.getParser(codeBlock.language);
    
    let functionNames: string[] = [];
    let classNames: string[] = [];
    let hasImports = false;
    let hasExports = false;
    let complexity: 'simple' | 'intermediate' | 'advanced' = 'simple';

    if (parser && this.languageDetector.isLanguageSupported(codeBlock.language)) {
      try {
        const tree = parser.parse(codeBlock.content);
        const analysisResult = this.analyzeASTNode(tree.rootNode, codeBlock.language);
        
        functionNames = analysisResult.functions;
        classNames = analysisResult.classes;
        hasImports = analysisResult.hasImports;
        hasExports = analysisResult.hasExports;
        complexity = this.calculateComplexity(codeBlock.content, analysisResult);
      } catch (error) {
        console.warn(`AST parsing failed for ${codeBlock.language}:`, error);
        // Fallback to simple text analysis
        const fallbackAnalysis = this.fallbackAnalysis(codeBlock.content, codeBlock.language);
        functionNames = fallbackAnalysis.functions;
        classNames = fallbackAnalysis.classes;
        hasImports = fallbackAnalysis.hasImports;
        hasExports = fallbackAnalysis.hasExports;
      }
    } else {
      // Use fallback text-based analysis
      const fallbackAnalysis = this.fallbackAnalysis(codeBlock.content, codeBlock.language);
      functionNames = fallbackAnalysis.functions;
      classNames = fallbackAnalysis.classes;
      hasImports = fallbackAnalysis.hasImports;
      hasExports = fallbackAnalysis.hasExports;
    }

    return {
      content: codeBlock.content,
      language: codeBlock.language,
      startLine: codeBlock.startLine,
      endLine: codeBlock.endLine,
      isExecutable: this.isExecutableCode(codeBlock.content, functionNames, classNames),
      containsImports: hasImports,
      containsExports: hasExports,
      functionNames,
      classNames,
      complexity
    };
  }

  /**
   * Analyze AST node to extract meaningful code constructs
   */
  private analyzeASTNode(node: Parser.SyntaxNode, language: string): {
    functions: string[];
    classes: string[];
    hasImports: boolean;
    hasExports: boolean;
    nodeCount: number;
  } {
    const functions: string[] = [];
    const classes: string[] = [];
    let hasImports = false;
    let hasExports = false;
    let nodeCount = 0;

    const importNodeTypes = ['import_statement', 'import_declaration', 'import_from_statement', 'use_declaration', 'preprocessing_directive'];
    const exportNodeTypes = ['export_statement', 'export_declaration'];
    const functionNodeTypes = IMPORTANT_NODE_TYPES[language as keyof typeof IMPORTANT_NODE_TYPES]?.filter(type => 
      type.includes('function') || type.includes('method')
    ) || [];
    const classNodeTypes = IMPORTANT_NODE_TYPES[language as keyof typeof IMPORTANT_NODE_TYPES]?.filter(type =>
      type.includes('class') || type.includes('struct') || type.includes('interface')
    ) || [];

    const traverse = (currentNode: Parser.SyntaxNode) => {
      nodeCount++;

      // Check for imports
      if (importNodeTypes.includes(currentNode.type)) {
        hasImports = true;
      }

      // Check for exports
      if (exportNodeTypes.includes(currentNode.type)) {
        hasExports = true;
      }

      // Extract function names
      if (functionNodeTypes.includes(currentNode.type)) {
        const name = this.extractIdentifierName(currentNode, language);
        if (name) functions.push(name);
      }

      // Extract class names
      if (classNodeTypes.includes(currentNode.type)) {
        const name = this.extractIdentifierName(currentNode, language);
        if (name) classes.push(name);
      }

      // Continue traversing child nodes
      for (const child of currentNode.children) {
        traverse(child);
      }
    };

    traverse(node);

    return { functions, classes, hasImports, hasExports, nodeCount };
  }

  /**
   * Extract identifier name from AST node
   */
  private extractIdentifierName(node: Parser.SyntaxNode, _language: string): string | null {
    // Look for identifier child nodes
    for (const child of node.children) {
      if (child.type === 'identifier' || child.type === 'type_identifier') {
        return child.text;
      }
      // For some languages, name might be nested deeper
      if (child.type === 'name' || child.type === 'function_name') {
        return child.text;
      }
    }
    return null;
  }

  /**
   * Fallback analysis using regex patterns when AST parsing fails
   */
  private fallbackAnalysis(code: string, language: string): {
    functions: string[];
    classes: string[];
    hasImports: boolean;
    hasExports: boolean;
  } {
    const functions: string[] = [];
    const classes: string[] = [];
    
    // Language-specific regex patterns
    const patterns = {
      javascript: {
        functions: [/function\s+(\w+)/g, /const\s+(\w+)\s*=\s*(?:async\s+)?\(/g, /(\w+)\s*:\s*(?:async\s+)?function/g],
        classes: [/class\s+(\w+)/g],
        imports: /import\s+.*from/,
        exports: /export\s+/
      },
      typescript: {
        functions: [/function\s+(\w+)/g, /const\s+(\w+)\s*=\s*(?:async\s+)?\(/g, /(\w+)\s*:\s*(?:async\s+)?function/g],
        classes: [/class\s+(\w+)/g, /interface\s+(\w+)/g],
        imports: /import\s+.*from/,
        exports: /export\s+/
      },
      python: {
        functions: [/def\s+(\w+)/g, /async\s+def\s+(\w+)/g],
        classes: [/class\s+(\w+)/g],
        imports: /(?:import\s+|from\s+.*\s+import)/,
        exports: /__all__\s*=/
      },
      java: {
        functions: [/(?:public|private|protected)?\s*(?:static)?\s*\w+\s+(\w+)\s*\(/g],
        classes: [/(?:public\s+)?class\s+(\w+)/g, /(?:public\s+)?interface\s+(\w+)/g],
        imports: /import\s+/,
        exports: /public\s+/
      }
    };

    const langPatterns = patterns[language as keyof typeof patterns] || patterns.javascript;

    // Extract functions
    for (const pattern of langPatterns.functions) {
      let match;
      while ((match = pattern.exec(code)) !== null) {
        if (match[1]) functions.push(match[1]);
      }
    }

    // Extract classes
    for (const pattern of langPatterns.classes) {
      let match;
      while ((match = pattern.exec(code)) !== null) {
        if (match[1]) classes.push(match[1]);
      }
    }

    return {
      functions,
      classes,
      hasImports: langPatterns.imports.test(code),
      hasExports: langPatterns.exports.test(code)
    };
  }

  /**
   * Calculate code complexity based on various factors
   */
  private calculateComplexity(code: string, analysis: { functions: string[]; classes: string[]; nodeCount: number }): 'simple' | 'intermediate' | 'advanced' {
    const lines = code.split('\n').length;
    const { functions, classes, nodeCount } = analysis;
    
    // Simple complexity score calculation
    let complexity = lines;
    complexity += functions.length * 10; // Functions add complexity
    complexity += classes.length * 15;   // Classes add more complexity
    complexity += nodeCount * 2;         // AST node count indicates structure complexity

    if (complexity <= this.complexityThreshold.simple) {
      return 'simple';
    } else if (complexity <= this.complexityThreshold.intermediate) {
      return 'intermediate';
    } else {
      return 'advanced';
    }
  }

  /**
   * Determine if code block contains executable code
   */
  private isExecutableCode(code: string, functions: string[], classes: string[]): boolean {
    // Has functions or classes
    if (functions.length > 0 || classes.length > 0) return true;
    
    // Has executable statements (not just declarations/comments)
    const executablePatterns = [
      /console\.log/,     // JavaScript console output
      /print\s*\(/,      // Python print
      /System\.out/,     // Java system output
      /std::cout/,       // C++ output
      /fmt\.Print/,      // Go print
      /println!/,        // Rust print
    ];
    
    return executablePatterns.some(pattern => pattern.test(code));
  }

  /**
   * Create document sections from content and analyzed code blocks
   */
  private createDocumentSections(content: string, codeBlocks: CodeBlock[]): DocumentationSection[] {
    const sections: DocumentationSection[] = [];
    const lines = content.split('\n');
    
    let currentSection: DocumentationSection = {
      title: '',
      content: '',
      type: 'paragraph',
      codeBlocks: []
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] || '';
      
      // Check for headings
      const headingMatch = line.match(/^(#{1,6})\s+(.+)/);
      if (headingMatch) {
        // Save previous section
        if (currentSection.content.trim()) {
          sections.push(currentSection);
        }
        
        // Start new section
        currentSection = {
          title: headingMatch[2] || '',
          content: '',
          type: 'heading',
          level: headingMatch[1]?.length || 1,
          codeBlocks: []
        };
        continue;
      }
      
      // Check if line is part of a code block
      const relevantCodeBlock = codeBlocks.find(block => 
        i >= block.startLine - 1 && i <= block.endLine - 1
      );
      
      if (relevantCodeBlock && !currentSection.codeBlocks.includes(relevantCodeBlock)) {
        currentSection.codeBlocks.push(relevantCodeBlock);
      }
      
      currentSection.content += line + '\n';
    }
    
    // Add final section
    if (currentSection.content.trim()) {
      sections.push(currentSection);
    }
    
    return sections;
  }

  /**
   * Generate intelligent chunks from document sections
   */
  private generateIntelligentChunks(sections: DocumentationSection[], originalContent: string): ASTDocumentChunk[] {
    const chunks: ASTDocumentChunk[] = [];
    
    for (const section of sections) {
      // Determine chunk type
      const chunkType = this.determineChunkType(section);
      
      // Split large sections if necessary
      if (section.content.length > this.chunkSizeLimit) {
        const subChunks = this.splitLargeSection(section, originalContent);
        chunks.push(...subChunks);
      } else {
        const lines = section.content.split('\n');
        chunks.push({
          content: section.content,
          type: chunkType,
          language: this.getPrimaryLanguage(section.codeBlocks),
          metadata: {
            startLine: 1,
            endLine: lines.length,
            complexity: this.calculateSectionComplexity(section),
            codeBlocks: section.codeBlocks,
            hasExecutableCode: section.codeBlocks.some(block => block.isExecutable)
          }
        });
      }
    }
    
    return chunks;
  }

  /**
   * Determine the type of a documentation chunk
   */
  private determineChunkType(section: DocumentationSection): 'code' | 'explanation' | 'example' | 'api-reference' | 'mixed' {
    const hasCode = section.codeBlocks.length > 0;
    const codeRatio = hasCode ? section.codeBlocks.reduce((sum, block) => 
      sum + block.content.length, 0) / section.content.length : 0;
    
    // Classify based on title and content patterns
    const title = section.title.toLowerCase();
    const content = section.content.toLowerCase();
    
    if (title.includes('api') || title.includes('reference') || content.includes('endpoint') || content.includes('parameter')) {
      return 'api-reference';
    }
    
    if (title.includes('example') || title.includes('usage') || content.includes('example:') || content.includes('try this:')) {
      return 'example';
    }
    
    if (codeRatio > 0.7) {
      return 'code';
    } else if (codeRatio > 0.3) {
      return 'mixed';
    } else {
      return 'explanation';
    }
  }

  /**
   * Get primary language from code blocks
   */
  private getPrimaryLanguage(codeBlocks: CodeBlock[]): string | undefined {
    if (codeBlocks.length === 0) return undefined;
    
    // Count languages by code content length
    const languageCounts: Record<string, number> = {};
    for (const block of codeBlocks) {
      languageCounts[block.language] = (languageCounts[block.language] || 0) + block.content.length;
    }
    
    // Return language with most code content
    const languages = Object.keys(languageCounts);
    if (languages.length === 0) return undefined;
    
    return languages.reduce((a, b) => 
      (languageCounts[a] || 0) > (languageCounts[b] || 0) ? a : b
    );
  }

  /**
   * Calculate complexity of a documentation section
   */
  private calculateSectionComplexity(section: DocumentationSection): 'simple' | 'intermediate' | 'advanced' {
    const codeComplexity = section.codeBlocks.length > 0 ? 
      Math.max(...section.codeBlocks.map(block => {
        switch (block.complexity) {
          case 'simple': return 1;
          case 'intermediate': return 2;
          case 'advanced': return 3;
        }
      })) : 0;
    
    const contentLines = section.content.split('\n').length;
    const totalScore = contentLines + (codeComplexity * 50);
    
    if (totalScore <= 100) return 'simple';
    if (totalScore <= 300) return 'intermediate';
    return 'advanced';
  }

  /**
   * Split large sections into smaller chunks while preserving context
   */
  private splitLargeSection(section: DocumentationSection, _originalContent: string): ASTDocumentChunk[] {
    const chunks: ASTDocumentChunk[] = [];
    const lines = section.content.split('\n');
    
    let currentChunk = '';
    let startLine = 1;
    
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] || '';
      
      if (currentChunk.length + line.length > this.chunkSizeLimit) {
        // Create chunk from accumulated content
        if (currentChunk.trim()) {
          const relevantCodeBlocks = section.codeBlocks.filter(block =>
            block.startLine >= startLine && block.startLine <= startLine + currentChunk.split('\n').length
          );
          
          chunks.push({
            content: currentChunk.trim(),
            type: this.determineChunkType({ ...section, codeBlocks: relevantCodeBlocks }),
            language: this.getPrimaryLanguage(relevantCodeBlocks),
            metadata: {
              startLine,
              endLine: startLine + currentChunk.split('\n').length - 1,
              complexity: this.calculateSectionComplexity({ ...section, codeBlocks: relevantCodeBlocks }),
              codeBlocks: relevantCodeBlocks,
              hasExecutableCode: relevantCodeBlocks.some(block => block.isExecutable)
            }
          });
        }
        
        currentChunk = line;
        startLine = i + 1;
      } else {
        currentChunk += (currentChunk ? '\n' : '') + line;
      }
    }
    
    // Add final chunk
    if (currentChunk.trim()) {
      const relevantCodeBlocks = section.codeBlocks.filter(block =>
        block.startLine >= startLine
      );
      
      chunks.push({
        content: currentChunk.trim(),
        type: this.determineChunkType({ ...section, codeBlocks: relevantCodeBlocks }),
        language: this.getPrimaryLanguage(relevantCodeBlocks),
        metadata: {
          startLine,
          endLine: startLine + currentChunk.split('\n').length - 1,
          complexity: this.calculateSectionComplexity({ ...section, codeBlocks: relevantCodeBlocks }),
          codeBlocks: relevantCodeBlocks,
          hasExecutableCode: relevantCodeBlocks.some(block => block.isExecutable)
        }
      });
    }
    
    return chunks;
  }

  /**
   * Check if content has API reference patterns
   */
  private hasApiReferencePatterns(content: string): boolean {
    const apiPatterns = [
      /api\s+reference/i,
      /endpoint/i,
      /parameter/i,
      /response/i,
      /request/i,
      /method\s*:/i,
      /url\s*:/i,
      /headers\s*:/i
    ];
    
    return apiPatterns.some(pattern => pattern.test(content));
  }
}