import { Link } from 'react-router-dom';
import { BrandMark } from './BrandMark';

export function Footer() {
  return (
    <footer className="safe-bottom mt-16 border-t border-[#14162B]/10 bg-white">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <BrandMark size={32} />
          <div>
            <p className="text-sm font-bold text-[#14162B]">GatherRoom — Live Event OS</p>
            <p className="text-xs text-[#525870]">
              One zero-download QR room for photos, projector shows, trivia &amp; keepsakes.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <Link
            to="/host"
            className="inline-flex min-h-[44px] items-center text-sm font-semibold text-[#F05A3B] hover:underline"
          >
            Make your own photo wall
          </Link>
          <Link
            to="/leagues"
            className="inline-flex min-h-[44px] items-center text-sm font-semibold text-[#14162B] hover:underline"
          >
            Trivia Leagues
          </Link>
          <Link
            to="/pricing"
            className="inline-flex min-h-[44px] items-center text-sm font-semibold text-[#14162B] hover:underline"
          >
            Event Passes
          </Link>
          <span className="rounded-full border border-[#14162B]/12 bg-[#FAF8F5] px-3 py-1.5 text-xs font-semibold text-[#525870]">
            Powered by PegPay
          </span>
        </div>
      </div>
    </footer>
  );
}
