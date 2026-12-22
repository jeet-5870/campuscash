import { Link } from 'react-router-dom';
import { Async, EmptyState, Facts, PageHeader, SkeletonGroup, SkeletonKpiGrid, SkeletonRow } from '../../components/ui';
import { useApi } from '../../hooks';
import { formatDate, inr } from '../../utils';

export default function Wallet() {
  const wallet = useApi('/wallet');
  const history = useApi('/wallet/transactions');

  return (
    <>
      <PageHeader title="Wallet" meta="Your CampusCash wallet balance in ₹ and the payouts credited when brands approve your content." />
      <Async resources={[wallet, history]} skeleton={<SkeletonGroup><SkeletonKpiGrid count={1} /><SkeletonRow count={3} /></SkeletonGroup>}>
        {({ summary }, { transactions }) => (
          <div className="stack">
            <section className="balance" aria-label="Balance summary">
              <div>
                <h2>Wallet balance</h2>
                <strong>{inr(summary.balance)}</strong>
                <p>Recorded earnings. Bank and UPI withdrawals are not available yet.</p>
              </div>
              <Facts items={[
                ['Total earned', inr(summary.total_earned)], ['Debited', inr(summary.total_debited)],
                ['Awaiting approval', inr(summary.awaiting_approval)], ['To be submitted', inr(summary.in_progress)],
              ]}
              />
            </section>
            {transactions.length ? (
              <table>
                <caption>Transactions</caption>
                <thead>
                  <tr><th scope="col">Date</th><th scope="col">Details</th><th scope="col" className="amount">Amount</th></tr>
                </thead>
                <tbody>
                  {transactions.map((item) => (
                    <tr key={item.id}>
                      <td data-label="Date">{formatDate(item.created_at)}</td>
                      <td data-label="Details">
                        <div>{item.description}<span className="muted">{item.company_name}</span></div>
                      </td>
                      <td data-label="Amount" className="amount">
                        <strong className={item.type === 'credit' ? 'money' : undefined}>
                          {item.type === 'credit' ? '+' : '−'}{inr(item.amount)}
                        </strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <EmptyState title="No earnings yet">
                <p>Payouts appear here when a brand approves your content.</p>
                <Link className="btn btn-primary" to="/student?tab=campaigns">Browse campaigns</Link>
              </EmptyState>
            )}
          </div>
        )}
      </Async>
    </>
  );
}
