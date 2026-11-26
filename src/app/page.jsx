import HomeTitle from '../components/landing/HomeTitle';
import Hero from '../components/landing/Hero';
import Categories from '../components/landing/Categories';
import HowItWorks from '../components/HowItWorks';
import ProjectExplorer from '../components/ProjectExplorer';
import Why from '../components/landing/Why';
import Credential from '../components/landing/Credential';
import Trust from '../components/landing/Trust';
import Cta from '../components/landing/Cta';
import './landing.css';

// Home page. The page itself is a server component; each section is a small client component because its text comes from the
// language switcher (t()). Section ids are linked from the header, the footer and the hero:
//   #hero  #categories  #how-it-works  #projects  #why  #credential  #trust  #cta
// SiteChrome provides <main id="main">, so there is no <main> here.
export default function HomePage() {
  return (
    <>
      <HomeTitle />
      <Hero />
      <Categories />
      <HowItWorks />
      <ProjectExplorer />
      <Why />
      <Credential />
      <Trust />
      <Cta />
    </>
  );
}
