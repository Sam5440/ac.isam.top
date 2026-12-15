import { badgeVariants } from '@/components/ui/badge';
import { JUDGE_LABELS, normalizeJudgeType } from '@/lib/judge-types.mjs';
import { cn } from '@/lib/utils';

export default function JudgeBadge({ type, className }) {
  const known = normalizeJudgeType(type);
  return (
    <span
      data-judge-type={known ?? 'unknown'}
      className={cn(
        badgeVariants({ variant: known ? 'secondary' : 'outline' }),
        'shrink-0 whitespace-nowrap',
        !known && 'text-muted-foreground border-dashed',
        className,
      )}
    >
      {known ? JUDGE_LABELS[known] : '题型待标注'}
    </span>
  );
}
