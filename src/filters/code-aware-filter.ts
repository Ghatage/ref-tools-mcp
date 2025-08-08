/**
 * @fileoverview Code-aware content filtering for intelligent documentation parsing
 */

import type { ASTDocumentChunk, ASTParsingResult } from '../ast/types';

export interface FilterConfig {
  maxTokens: number;
  prioritizeCode: boolean;
  includeContext: boolean;
  languagePreference?: string;
  complexityPreference?: 'simple' | 'intermediate' | 'advanced';
  searchQuery?: string;
}

export interface FilterResult {
  content: string;
  tokensUsed: number;
  chunksIncluded: number;
  languagesIncluded: string[];
  hasExecutableCode: boolean;
}

export class CodeAwareContentFilter {
  private readonly APPROXIMATE_TOKENS_PER_CHAR = 0.25; // Rough estimate: ~4 chars per token

  /**
   * Filter documentation content based on AST analysis and relevance
   */
  filterByRelevance(
    astResult: ASTParsingResult, 
    query: string, 
    config: FilterConfig
  ): FilterResult {
    const rankedChunks = this.rankChunksByRelevance(astResult.chunks, query, config);
    const selectedChunks = this.selectOptimalChunks(rankedChunks, config);
    
    return this.buildFilterResult(selectedChunks, config);
  }

  /**
   * Rank chunks by relevance to the search query and configuration
   */
  private rankChunksByRelevance(
    chunks: ASTDocumentChunk[], 
    query: string, 
    config: FilterConfig
  ): Array<ASTDocumentChunk & { relevanceScore: number }> {
    return chunks.map(chunk => ({
      ...chunk,
      relevanceScore: this.calculateRelevanceScore(chunk, query, config)
    })).sort((a, b) => b.relevanceScore - a.relevanceScore);
  }

  /**
   * Calculate relevance score for a chunk
   */
  private calculateRelevanceScore(
    chunk: ASTDocumentChunk, 
    query: string, 
    config: FilterConfig
  ): number {
    let score = 0;
    const queryLower = query.toLowerCase();
    const contentLower = chunk.content.toLowerCase();

    // Base relevance from content matching
    score += this.calculateContentRelevance(contentLower, queryLower);

    // Type-based scoring
    score += this.getTypeScore(chunk.type, queryLower);

    // Language preference bonus
    if (config.languagePreference && chunk.language === config.languagePreference) {
      score += 20;
    }

    // Complexity preference
    if (config.complexityPreference) {
      score += this.getComplexityScore(chunk.metadata.complexity, config.complexityPreference);
    }

    // Executable code bonus if prioritizing code
    if (config.prioritizeCode && chunk.metadata.hasExecutableCode) {
      score += 15;
    }

    // Code block quality bonus
    score += this.getCodeQualityScore(chunk);

    return score;
  }

  /**
   * Calculate content relevance using keyword matching
   */
  private calculateContentRelevance(content: string, query: string): number {
    let score = 0;
    const queryWords = query.split(/\s+/).filter(word => word.length > 2);
    
    for (const word of queryWords) {
      // Exact word matches
      const exactMatches = (content.match(new RegExp(`\\b${word.toLowerCase()}\\b`, 'g')) || []).length;
      score += exactMatches * 5;
      
      // Partial matches
      const partialMatches = (content.match(new RegExp(word.toLowerCase(), 'g')) || []).length;
      score += partialMatches * 2;
    }

    // Phrase matching bonus
    if (content.includes(query.toLowerCase())) {
      score += 10;
    }

    return score;
  }

  /**
   * Get score based on chunk type and query intent
   */
  private getTypeScore(type: string, query: string): number {
    const typeScores: Record<string, number> = {
      'api-reference': query.includes('api') || query.includes('reference') ? 25 : 10,
      'example': query.includes('example') || query.includes('how') || query.includes('usage') ? 25 : 15,
      'code': query.includes('code') || query.includes('implementation') ? 20 : 10,
      'mixed': 15,
      'explanation': query.includes('explain') || query.includes('what') || query.includes('why') ? 20 : 5
    };

    return typeScores[type] || 0;
  }

  /**
   * Get score based on complexity preference
   */
  private getComplexityScore(
    chunkComplexity: 'simple' | 'intermediate' | 'advanced',
    preferredComplexity: 'simple' | 'intermediate' | 'advanced'
  ): number {
    if (chunkComplexity === preferredComplexity) return 10;
    
    const complexityOrder = ['simple', 'intermediate', 'advanced'];
    const chunkIndex = complexityOrder.indexOf(chunkComplexity);
    const prefIndex = complexityOrder.indexOf(preferredComplexity);
    
    // Closer complexity levels get higher scores
    const distance = Math.abs(chunkIndex - prefIndex);
    return Math.max(0, 5 - distance * 2);
  }

  /**
   * Get score based on code block quality
   */
  private getCodeQualityScore(chunk: ASTDocumentChunk): number {
    let score = 0;
    
    for (const codeBlock of chunk.metadata.codeBlocks) {
      // Executable code bonus
      if (codeBlock.isExecutable) score += 5;
      
      // Complete code bonus (has functions/classes)
      if (codeBlock.functionNames.length > 0) score += 3;
      if (codeBlock.classNames.length > 0) score += 3;
      
      // Import/export context bonus
      if (codeBlock.containsImports) score += 2;
      if (codeBlock.containsExports) score += 2;
    }
    
    return Math.min(score, 15); // Cap the code quality bonus
  }

  /**
   * Select optimal chunks within token limit
   */
  private selectOptimalChunks(
    rankedChunks: Array<ASTDocumentChunk & { relevanceScore: number }>, 
    config: FilterConfig
  ): Array<ASTDocumentChunk & { relevanceScore: number }> {
    const selected: Array<ASTDocumentChunk & { relevanceScore: number }> = [];
    let currentTokens = 0;
    const maxTokens = config.maxTokens;

    // Always include top chunk if it fits
    if (rankedChunks.length > 0) {
      const topChunk = rankedChunks[0]!; // Safe because we checked length > 0
      const chunkTokens = this.estimateTokens(topChunk.content);
      
      if (chunkTokens <= maxTokens) {
        selected.push(topChunk);
        currentTokens = chunkTokens;
      }
    }

    // Add additional chunks based on relevance and token budget
    for (let i = 1; i < rankedChunks.length; i++) {
      const chunk = rankedChunks[i]!; // Safe because we're iterating within bounds
      const chunkTokens = this.estimateTokens(chunk.content);
      
      if (currentTokens + chunkTokens <= maxTokens) {
        // Check for content overlap/duplication
        if (!this.hasSignificantOverlap(chunk, selected)) {
          selected.push(chunk);
          currentTokens += chunkTokens;
        }
      }
    }

    return selected;
  }

  /**
   * Check if a chunk has significant overlap with already selected chunks
   */
  private hasSignificantOverlap(
    chunk: ASTDocumentChunk,
    selectedChunks: ASTDocumentChunk[]
  ): boolean {
    const chunkWords = new Set(chunk.content.toLowerCase().split(/\s+/));
    
    for (const selected of selectedChunks) {
      const selectedWords = new Set(selected.content.toLowerCase().split(/\s+/));
      const intersection = new Set([...chunkWords].filter(word => selectedWords.has(word)));
      const overlapRatio = intersection.size / Math.min(chunkWords.size, selectedWords.size);
      
      // If more than 60% overlap, consider it duplicate
      if (overlapRatio > 0.6) {
        return true;
      }
    }
    
    return false;
  }

  /**
   * Build the final filter result
   */
  private buildFilterResult(
    selectedChunks: Array<ASTDocumentChunk & { relevanceScore: number }>,
    _config: FilterConfig
  ): FilterResult {
    // Sort chunks by their original order for better readability
    const sortedChunks = selectedChunks.sort((a, b) => 
      a.metadata.startLine - b.metadata.startLine
    );

    // Combine content with proper separation
    const combinedContent = this.combineChunksIntelligently(sortedChunks);
    
    const tokensUsed = this.estimateTokens(combinedContent);
    const languagesIncluded = [...new Set(
      selectedChunks
        .map(chunk => chunk.language)
        .filter(lang => lang !== undefined)
    )] as string[];
    
    const hasExecutableCode = selectedChunks.some(chunk => 
      chunk.metadata.hasExecutableCode
    );

    return {
      content: combinedContent,
      tokensUsed,
      chunksIncluded: selectedChunks.length,
      languagesIncluded,
      hasExecutableCode
    };
  }

  /**
   * Combine chunks intelligently with appropriate separators
   */
  private combineChunksIntelligently(
    chunks: Array<ASTDocumentChunk & { relevanceScore: number }>
  ): string {
    if (chunks.length === 0) return '';
    if (chunks.length === 1) return chunks[0]!.content;

    const combined: string[] = [];
    
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i]!; // Safe because we're iterating within bounds
      const nextChunk = chunks[i + 1];
      
      combined.push(chunk.content);
      
      // Add separator between chunks if needed
      if (nextChunk) {
        // Different types get more separation
        if (chunk.type !== nextChunk.type) {
          combined.push('\n---\n');
        } else {
          combined.push('\n\n');
        }
      }
    }
    
    return combined.join('');
  }

  /**
   * Maintain code boundaries when truncating content
   */
  maintainCodeBoundaries(content: string, maxLength: number): string {
    if (content.length <= maxLength) return content;

    const lines = content.split('\n');
    let truncated = '';
    let inCodeBlock = false;
    
    for (const line of lines) {
      // Check for code block markers
      if (line.match(/^```/)) {
        inCodeBlock = !inCodeBlock;
      }
      
      // If adding this line would exceed limit
      if (truncated.length + line.length + 1 > maxLength) {
        // If we're in a code block, try to close it properly
        if (inCodeBlock) {
          truncated += '\n```';
        }
        truncated += '\n\n[Content truncated to fit token limit]';
        break;
      }
      
      truncated += (truncated ? '\n' : '') + line;
    }
    
    return truncated;
  }

  /**
   * Prioritize executable examples over abstract code
   */
  prioritizeExecutableExamples(chunks: ASTDocumentChunk[]): ASTDocumentChunk[] {
    return chunks.sort((a, b) => {
      // Executable code gets higher priority
      const aExecutable = a.metadata.hasExecutableCode ? 1 : 0;
      const bExecutable = b.metadata.hasExecutableCode ? 1 : 0;
      
      if (aExecutable !== bExecutable) {
        return bExecutable - aExecutable;
      }
      
      // Examples get higher priority than explanations
      const typeOrder = { 'example': 4, 'code': 3, 'api-reference': 2, 'mixed': 1, 'explanation': 0 };
      const aTypeScore = typeOrder[a.type as keyof typeof typeOrder] || 0;
      const bTypeScore = typeOrder[b.type as keyof typeof typeOrder] || 0;
      
      return bTypeScore - aTypeScore;
    });
  }

  /**
   * Estimate token count from text (rough approximation)
   */
  private estimateTokens(text: string): number {
    return Math.ceil(text.length * this.APPROXIMATE_TOKENS_PER_CHAR);
  }
}