import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getMyPublishedUpcomingShifts, getMyShiftRequests, getMyShiftRequestBranches, getSwapCandidates } from "@/app/actions/shiftRequests";
import RequestsView from "./RequestsView";

export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ shiftId?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const { shiftId } = await searchParams;
  const [shifts, requests, candidates, branches] = await Promise.all([getMyPublishedUpcomingShifts(), getMyShiftRequests(), getSwapCandidates(), getMyShiftRequestBranches()]);
  return <RequestsView shifts={shifts.map((s) => ({ ...s, date: s.date.toISOString() }))} requests={requests.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), shift: r.shift ? { ...r.shift, date: r.shift.date.toISOString() } : null, proposedDate: r.proposedDate ? r.proposedDate.toISOString() : null }))} candidates={candidates} branches={branches} initialShiftId={shiftId} />;
}
