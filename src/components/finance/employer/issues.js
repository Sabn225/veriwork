// Words for what the engine's draft check reports. The engine's own messages are English; the screen says the same thing in the language of the page.
export function issueText(t, f, issue, { settings, payoutPolicy }) {
  const { field, code } = issue;
  switch (field) {
    case 'talentBudget': return t('fin.emp.v.talentBudget', { min: f.money(settings.minTalentBudget) });
    case 'payout.sum': return code === 'PAYOUT_PERCENT_SUM' ? t('fin.err.PAYOUT_PERCENT_SUM') : t('fin.emp.v.pctEach');
    case 'payout.round1':
    case 'payout.round2': return t('fin.emp.v.roundMin', { n: field.slice(-1), min: f.pct(payoutPolicy.minRoundBps) });
    case 'payout.round3': return t('fin.emp.v.round3Min', { min: f.pct(payoutPolicy.minRound3Bps) });
    case 'payout.maxParticipants': return t('fin.emp.v.maxParticipants', { max: payoutPolicy.maxParticipants });
    case 'payout.maxFinalists': return t('fin.emp.v.maxFinalists', { max: payoutPolicy.maxFinalists });
    case 'payout.maxWinners': return t('fin.emp.v.oneWinner');
    case 'eligibility.requiredLevel': return t('fin.emp.v.requiredLevel');
    case 'terms.ip': return t('fin.emp.v.ip');
    default:
      if (field.startsWith('roundSpecs.')) return t('fin.emp.v.roundSpec', { n: Number(field.split('.')[1]) + 1 });
      return t(`fin.emp.v.${field}`);
  }
}

// A person who picks a problem from the summary lands on the control that shows it (every control carries data-field="<engine field>").
export function focusField(field) {
  const node = typeof document !== 'undefined' ? document.querySelector(`[data-field="${field}"]`) : null;
  if (node) node.focus();
}
