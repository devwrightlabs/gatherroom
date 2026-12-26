import { Link } from 'react-router-dom';
import { usePageMeta } from '../utils/api';

export function NotFoundPage() {
  usePageMeta('Page Not Found | GatherRoom', { is404: true });

  return (
    <main id="main" className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center px-4 py-16 text-center">
      <span className="rounded-full bg-[#F05A3B]/10 px-4 py-1.5 text-xs font-extrabold text-[#F05A3B]">
        404 • ROOM OR PAGE NOT FOUND
      </span>
      <h1 className="mt-4 text-3xl font-black text-[#14162B]">This GatherRoom link doesn’t exist</h1>
      <p className="mt-2 text-sm text-[#525870]">
        Double-check your 4-letter room code or head back home to launch a fresh live event room.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link
          to="/"
          className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[#14162B] px-5 text-sm font-extrabold text-white hover:bg-[#23274A]"
        >
          Back to Home
        </Link>
        <Link
          to="/room/DEMO26"
          className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[#F05A3B] px-5 text-sm font-extrabold text-white hover:bg-[#D94527]"
        >
          Try Live Demo Room
        </Link>
      </div>
    </main>
  );
}
