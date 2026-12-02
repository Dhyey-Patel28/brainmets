/**
 * Development-only: the earlier research-dashboard pages, kept working for reference and for exercising the
 * synthetic fixtures. Reached at /#/dev/<page> in `npm run dev`; excluded from production builds.
 * (The presentation-mode page, Present.tsx, is kept in this folder but intentionally not routed.)
 */
import { Link, Route, Routes } from 'react-router-dom';
import './legacy.css';
import { CaseProvider } from '../lib/CaseContext';
import { Annotations } from './Annotations';
import { Compare } from './Compare';
import { DataExport } from './DataExport';
import { Explorer } from './Explorer';
import { Failures } from './Failures';
import { Lessons } from './Lessons';
import { Methods } from './Methods';
import { Overview } from './Overview';
import { Results } from './Results';
import { SmallLesions } from './SmallLesions';

const PAGES = [
  ['overview', 'Overview'], ['explorer', 'Explorer'], ['compare', 'Compare'], ['annotations', 'Annotations'], ['small-lesions', 'Small lesions'],
  ['failures', 'Failures'], ['results', 'Results (verification)'], ['methods', 'Methods'], ['lessons', 'Lessons'], ['data', 'Data & export'],
] as const;

export default function DevRoutes() {
  return (
    <CaseProvider>
      <nav className="dev-nav" aria-label="Development pages">{PAGES.map(([p, l]) => <Link key={p} to={`/dev/${p}`}>{l}</Link>)}</nav>
      <Routes>
        <Route path="overview" element={<Overview />} />
        <Route path="explorer" element={<Explorer />} />
        <Route path="compare" element={<Compare />} />
        <Route path="annotations" element={<Annotations />} />
        <Route path="small-lesions" element={<SmallLesions />} />
        <Route path="failures" element={<Failures />} />
        <Route path="results" element={<Results />} />
        <Route path="methods" element={<Methods />} />
        <Route path="lessons" element={<Lessons />} />
        <Route path="data" element={<DataExport />} />
        <Route path="*" element={<Overview />} />
      </Routes>
    </CaseProvider>
  );
}
