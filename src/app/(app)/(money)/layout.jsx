import FinanceProvider from '../../../components/finance/FinanceProvider';

// The money screens (employer projects, earnings, finance control, founder dashboard). They run on the browser demo of the payout engine:
// the provider builds it on first use, and the demo bar tells the visitor what is simulated. The route group adds no URL segment.
export default function MoneyLayout({ children }) {
  return <FinanceProvider>{children}</FinanceProvider>;
}
