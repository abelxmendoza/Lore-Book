import { useState } from 'react';
import { Sparkles, Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';

type AISuggestion = {
  suggestion: string;
  explanation: string;
  confidence: number;
  reasoning: string[];
  action: 'accept_left' | 'accept_right' | 'merge' | 'dismiss';
};

type AIResolutionSuggestionsProps = {
  leftText: string;
  rightText: string;
  onSuggestionAccept?: (suggestion: AISuggestion) => void;
  onSuggestionDismiss?: () => void;
  loading?: boolean;
};

/**
 * AI resolution suggestions for contradictions.
 *
 * There is no suggestions API yet, so this renders an honest empty state.
 * It previously fabricated a suggestion with invented confidence and
 * reasoning after a timeout — removed Dec 2026 (trust-bug audit): a memory
 * product must never present invented analysis as real.
 */
export const AIResolutionSuggestions = ({
  loading = false,
}: AIResolutionSuggestionsProps) => {
  const [expanded, setExpanded] = useState(true);

  if (loading) {
    return (
      <Card className="bg-black/40 border-border/60">
        <CardHeader>
          <CardTitle className="text-lg text-white flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            AI Suggestions
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
            <span className="ml-3 text-white/60">Analyzing contradiction...</span>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="bg-black/40 border-border/60">
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="text-lg text-white flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            AI Suggestions
          </CardTitle>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setExpanded(!expanded)}
            className="text-white/60 hover:text-white"
          >
            {expanded ? 'Collapse' : 'Expand'}
          </Button>
        </div>
      </CardHeader>
      {expanded && (
        <CardContent>
          <p className="text-sm text-white/60">
            No suggestions yet. AI-assisted resolution isn't available for this
            contradiction — compare the two statements and choose which one
            belongs in your lore.
          </p>
        </CardContent>
      )}
    </Card>
  );
};
