import { Card, CardContent } from '../ui/card';
import { Wisp, WispEmoji } from '../Wisp';

interface EmptyStateProps {
  title?: string;
  description?: string;
  icon?: React.ReactNode;
}

export const EmptyState = ({
  title = 'No Data Available',
  description = 'There\'s nothing to display here yet.',
  icon,
}: EmptyStateProps) => {
  return (
    <Card className="bg-white/[0.03] border-white/10 rounded-2xl">
      <CardContent className="p-8 sm:p-12 text-center">
        {icon || (
          <div className="mb-4 flex flex-col items-center gap-1">
            <Wisp className="h-16 w-16" />
            <span className="text-xs text-white/35"><WispEmoji /> Wisp is keeping watch — nothing woven here yet</span>
          </div>
        )}
        <h3 className="text-base sm:text-lg font-semibold text-white/70 mb-2">{title}</h3>
        <p className="text-sm text-white/40 max-w-sm mx-auto leading-relaxed">{description}</p>
      </CardContent>
    </Card>
  );
};
