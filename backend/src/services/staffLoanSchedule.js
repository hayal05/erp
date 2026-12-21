// Shared pure calculations: the browser preview and persisted schedule use the
// exact same rules, while the server always validates terms independently.
export {staffLoanQuote,staffLoanInstallments} from '../../../shared/staffLoans.mjs';
