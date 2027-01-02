import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Award, ShieldCheck, Trophy } from 'lucide-react';
import { apiJson, usePageMeta, type LeagueData } from '../utils/api';
import { EmptyStateCard, ErrorStateCard, LoadingSkeletonGrid } from '../components/StateViews';

export function LeaguesPage() {
  usePageMeta('Recurring Club & Bar Trivia Leagues | GatherRoom', {
    description: 'Multi-week venue and club trivia league standings with Pi Auth verified hosts and players.',
  });

  const [leagues, setLeagues] = useState<LeagueData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiJson<{ leagues: LeagueData[] }>('/api/leagues');
      setLeagues(res.leagues);
    } catch (e: any) {
      setError(String(e?.message || 'Could not load leagues'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <main id="main" className="mx-auto max-w-6xl space-y-8 px-4 py-8">
      <section className="rounded-3xl bg-[#14162B] p-6 text-white sm:p-8">
        <div className="inline-flex items-center gap-2 rounded-full bg-[#EAB308]/20 px-3 py-1 text-xs font-bold text-[#FDE68A]">
          <Trophy className="h-4 w-4 text-[#EAB308]" aria-hidden="true" />
          Pi Auth Verified Hosts &amp; Players • Zero Wagering
        </div>
        <h1 className="mt-3 text-3xl font-black sm:text-4xl">Recurring Club &amp; Bar Trivia Leagues</h1>
        <p className="mt-2 max-w-2xl text-sm text-white/75 sm:text-base">
          Turn weekly bar trivia, church hall game nights, and Pi community meetups into a season-long
          leaderboard. Players keep their verified Pi handle across every week.
        </p>
      </section>

      {loading && <LoadingSkeletonGrid count={2} />}
      {!loading && error && <ErrorStateCard message={error} onRetry={load} />}

      {!loading && !error && leagues.length === 0 && (
        <EmptyStateCard
          title="No leagues yet"
          description="Start a weekly trivia league room and your season standings will show up here."
          ctaLabel="Start a Weekly Trivia League Room"
          onCta={() => navigate('/host')}
        />
      )}

      {!loading && !error && leagues.length > 0 && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {leagues.map((lg) => (
            <section key={lg.id} className="rounded-3xl border border-[#14162B]/10 bg-white p-6 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-[#F05A3B]">
                    {lg.seasonLabel}
                  </span>
                  <h2 className="mt-1 text-xl font-black text-[#14162B]">{lg.venueName}</h2>
                  <p className="text-xs text-[#525870]">Verified Host: {lg.hostUsername}</p>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#10B981]/15 px-3 py-1 text-xs font-bold text-[#065F46]">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Pi Verified
                </span>
              </div>

              <ol className="mt-5 space-y-2.5">
                {lg.standings.map((row) => (
                  <li
                    key={row.playerUsername}
                    className="flex items-center justify-between rounded-2xl bg-[#FAF8F5] px-4 py-3 text-sm"
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={
                          'flex h-8 w-8 items-center justify-center rounded-full text-xs font-black ' +
                          (row.rank === 1
                            ? 'bg-[#EAB308] text-[#14162B]'
                            : row.rank === 2
                              ? 'bg-[#CBD5E1] text-[#14162B]'
                              : row.rank === 3
                                ? 'bg-[#F05A3B] text-white'
                                : 'bg-[#14162B]/10 text-[#14162B]')
                        }
                      >
                        #{row.rank}
                      </span>
                      <div>
                        <p className="font-extrabold text-[#14162B]">{row.playerUsername}</p>
                        <p className="text-xs text-[#525870]">
                          {row.weeksPlayed} weeks • {row.wins} weekly wins
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="font-black text-[#14162B]">{row.totalPoints.toLocaleString()} pts</p>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#065F46]">
                        <Award className="h-3 w-3" aria-hidden="true" />
                        Bragging Rights
                      </span>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}

      <div className="flex justify-center">
        <Link
          to="/host"
          className="inline-flex min-h-[48px] items-center justify-center rounded-2xl bg-[#F05A3B] px-6 text-sm font-extrabold text-white shadow-md hover:bg-[#D94527]"
        >
          Start a Weekly Trivia League Room
        </Link>
      </div>
    </main>
  );
}
