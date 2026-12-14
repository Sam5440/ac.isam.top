import SimulatorProblemSession from '@/components/simulator/SimulatorProblemSession';

export default async function SimulatorProblemsLayout({ children, params }) {
  const { contestId } = await params;
  return <SimulatorProblemSession key={contestId} contestId={contestId}>{children}</SimulatorProblemSession>;
}
