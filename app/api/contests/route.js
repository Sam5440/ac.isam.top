import { getAllContests } from '@/lib/data';
import { queryContests } from '@/lib/contest-query.mjs';
import { privateContestSummaries } from '@/lib/private-data.mjs';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const contests = [...getAllContests(), ...privateContestSummaries()];
  return Response.json(queryContests(contests, new URL(request.url).searchParams), {
    headers: { 'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=3600' },
  });
}
