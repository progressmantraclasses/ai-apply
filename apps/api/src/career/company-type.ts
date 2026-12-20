import type { CompanyType } from '@applypilot/shared-types';

const SERVICE = ['tcs', 'tata consultancy', 'infosys', 'wipro', 'hcl', 'hcltech', 'cognizant', 'accenture', 'capgemini', 'tech mahindra', 'ltimindtree', 'lti', 'mindtree', 'mphasis', 'hexaware', 'genpact', 'coforge', 'persistent', 'zensar', 'cyient', 'birlasoft', 'sonata', 'niit tech', 'virtusa', 'ibm', 'dxc', 'kpmg', 'deloitte', 'pwc', 'ey', 'ernst', 'wns', 'concentrix', 'teleperformance', 'ltts', 'larsen', 'mastek', 'happiest minds'];
const PRODUCT = ['google', 'microsoft', 'amazon', 'adobe', 'atlassian', 'flipkart', 'razorpay', 'zomato', 'swiggy', 'paytm', 'phonepe', 'intuit', 'oracle', 'sap', 'salesforce', 'uber', 'ola', 'meesho', 'cred', 'zerodha', 'freshworks', 'zoho', 'browserstack', 'postman', 'cisco', 'intel', 'nvidia', 'qualcomm', 'vmware', 'servicenow', 'walmart', 'paypal', 'linkedin', 'netflix', 'apple', 'meta', 'dell', 'hp ', 'samsung', 'sprinklr', 'groww', 'upstox', 'myntra', 'nykaa', 'dream11', 'make my trip', 'makemytrip', 'ebay', 'twilio', 'workday', 'thoughtworks'];
const GOVT = ['isro', 'drdo', 'bhel', 'ntpc', 'ongc', 'bsnl', 'nic ', 'national informatics', 'bharat electronics', 'hal ', 'hindustan aeronautics', 'gail', 'iocl', 'indian oil', 'sail', 'coal india', 'govt', 'government', 'ministry', 'public sector', 'psu'];

/** Best-effort company type from the name (and optional description). Returns null when unsure. */
export function classifyCompanyType(name: string, description?: string | null): CompanyType | null {
  const n = ` ${(name || '').toLowerCase().replace(/[^a-z0-9& ]/g, ' ')} `;
  const hit = (list: string[]) => list.some((k) => n.includes(` ${k.trim()} `) || (k.length > 4 && n.includes(k.trim())));
  if (hit(GOVT)) return 'GOVT';
  if (hit(SERVICE)) return 'SERVICE';
  if (hit(PRODUCT)) return 'PRODUCT';
  const d = (description || '').slice(0, 2000).toLowerCase();
  if (/\b(early[- ]stage|seed[- ]funded|series [abc]\b|fast[- ]growing startup|we are a startup|startup)\b/.test(d)) return 'STARTUP';
  if (/\b(it services|consulting firm|outsourcing|client projects|system integrator)\b/.test(d)) return 'SERVICE';
  return null;
}
