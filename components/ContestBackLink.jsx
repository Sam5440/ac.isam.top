'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

import { Button } from '@/components/ui/button';

function BackLink({ href, label }) {
  return (
    <Button asChild variant="ghost" size="sm">
      <Link href={href} prefetch={false} className="text-muted-foreground">
        <ArrowLeft className="size-4" />
        {label}
      </Link>
    </Button>
  );
}

function ContestBackLinkContent({ fallback }) {
  const requested = useSearchParams().get('from');
  if (requested === '/contests' || requested?.startsWith('/contests?')) {
    return <BackLink href={requested} label="全部比赛" />;
  }
  return fallback;
}

export default function ContestBackLink({ isSimulator = false, isPrivate = false }) {
  if (isSimulator) return <BackLink href="/simulator" label="模拟赛工作台" />;
  const fallback = isPrivate
    ? <BackLink href="/contests/private" label="私有化" />
    : <BackLink href="/contests" label="全部比赛" />;
  return (
    <Suspense fallback={fallback}>
      <ContestBackLinkContent fallback={fallback} />
    </Suspense>
  );
}
