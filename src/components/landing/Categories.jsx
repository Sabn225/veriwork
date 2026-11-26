'use client';
import Link from 'next/link';
import Icon from '../ui/Icon';
import { useLanguage } from '../../lib/LanguageContext';
import { CATEGORY_ICONS, CATEGORY_SKILLS, PROJECT_CATEGORIES } from './data';

// Popular categories: one tile per category of the sample listings, each opening /projects with that category already applied.
// The line under each name lists skills that appear in the sample listings of that category.
export default function Categories() {
  const { t } = useLanguage();
  return (
    <section className="lp-section lp-cats" id="categories" aria-labelledby="cats-title">
      <div className="container">
        <header className="lp-head">
          <div>
            <h2 id="cats-title" className="section-title">{t('cats.title')}</h2>
            <p className="section-lead">{t('cats.lead')}</p>
          </div>
          <Link className="link-arrow" href="/projects">
            {t('cats.browse')}
            <Icon name="arrow-right" />
          </Link>
        </header>

        <ul className="lp-cat-grid">
          {PROJECT_CATEGORIES.map((id) => (
            <li key={id}>
              <Link className="lp-cat" href={`/projects?category=${id}`}>
                <span className="icon-tile"><Icon name={CATEGORY_ICONS[id]} /></span>
                <span className="lp-cat-name">{t(`cat.${id}`)}</span>
                <span className="lp-cat-skills">{CATEGORY_SKILLS[id].slice(0, 3).join(' · ')}</span>
              </Link>
            </li>
          ))}
          <li>
            <Link className="lp-cat lp-cat-all" href="/projects">
              <span className="icon-tile"><Icon name="grid" /></span>
              <span className="lp-cat-name">{t('cats.allTile')}</span>
              <span className="lp-cat-skills">{t('cats.allTileText')}</span>
            </Link>
          </li>
        </ul>
      </div>
    </section>
  );
}
