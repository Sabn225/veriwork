'use client';
import Button from './ui/Button';
import EmptyState from './ui/EmptyState';
import { useLanguage } from '../lib/LanguageContext';
import { usePageTitle } from '../lib/usePageTitle';

// Content of app/not-found.jsx: says what happened and offers two places that do exist.
export default function NotFoundView() {
  const { t } = useLanguage();
  usePageTitle('nf.title');
  return (
    <div className="container nf">
      <EmptyState
        as="h1"
        icon="search"
        title={t('nf.title')}
        text={t('nf.text')}
        actions={(
          <>
            <Button href="/" icon="home">{t('nf.home')}</Button>
            <Button href="/projects" variant="outline">{t('nf.projects')}</Button>
          </>
        )}
      />
    </div>
  );
}
