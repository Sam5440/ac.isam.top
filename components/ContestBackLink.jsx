'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

import { Button } from '@/components/ui/button';

function ContestBackLinkContent({ isSimulator }) {
  const searchParams = useSearchParams();
  const requested = searchParams.get('from');
  const returnToContests = requested === '/contests' || requested?.startsWith('/contests?');
  const href = isSimulator ? '/simulator' : returnToContests ? requested : '/contests';
  const label = isSimulator ? '模拟赛工作台' : '全部比赛';

  return (
    <Button asChild variant="ghost" size="sm">
      <Link href={href} className="text-muted-foreground">
        <ArrowLeft className="size-4" />
        {label}
      </Link>
    </Button>
  );
}

export default function ContestBackLink({ isSimulator = false }) {
  const fallback = isSimulator ? '/simulator' : '/contests';
  return (
    <Suspense fallback={
      <Button asChild variant="ghost" size="sm">
        <Link href={fallback} className="text-muted-foreground">
          <ArrowLeft className="size-4" />
          {isSimulator ? '模拟赛工作台' : '全部比赛'}
        </Link>
      </Button>
    }>
      <ContestBackLinkContent isSimulator={isSimulator} />
    </Suspense>
  );
}
