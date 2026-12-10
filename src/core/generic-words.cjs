'use strict';

/**
 * Words that carry no identifying information on their own.
 *
 * A local model asked "is this identifying?" over-flags these: it hid "Week",
 * "Phase", "Discovery", "Iteration", "Users", "Plan" and "Launch" on a real
 * document, because they were capitalised and sat at the start of a line. It
 * got every actual name and place right, but it cannot tell a capitalised
 * common noun from a capitalised proper noun.
 *
 * So the common nouns are removed before the model is asked anything. The model
 * only ever sees candidates that might be identifying, which is the question it
 * is actually good at answering.
 *
 * The list is a noun list, not a sentence list. A word is generic if it names a
 * common thing: a unit of time, a project phase, a business practice, a
 * technology, a document section.
 */

const GENERIC_WORDS = new Set([
  // Time and schedule
  'seamless', 'smooth', 'unified', 'consistent', 'consistency', 'standardized',
  'standardised', 'centralized', 'centralised', 'streamlined', 'optimized',
  'simplified', 'enhanced', 'advanced', 'comprehensive', 'continuous',
  'continuous', 'iteration', 'iterative', 'iterations', 'refinement', 'refinements',
  'agile', 'lean', 'robust', 'scalable', 'secure', 'reliable', 'efficient',
  'effective', 'intuitive', 'user-friendly', 'mobile-friendly', 'end-to-end',
  'cross-county', 'cross-device', 'cross-platform', 'real-world', 'real-time',
  'pre-launch', 'post-launch', 'feedback-driven', 'ready', 'readiness',
  'approval', 'preparation', 'confirmation', 'channels', 'reporting', 'outline',
  'gathering', 'proceeding', 'purpose', 'subsequent', 'ongoing', 'regular',
  'unified', 'provides', 'solving', 'applications', 'display', 'selection',
  'creation', 'mockups', 'flow', 'experience', 'responsibilities', 'boundaries',
  'prioritization', 'definition', 'feasibility', 'technical', 'access', 'source',
  'code', 'check', 'assess', 'metrics', 'identification', 'setting', 'assurance',
  'quality', 'layering', 'translation', 'mapping', 'basic', 'simple',
  'application', 'transitions', 'navigating', 'geographic', 'information',
  'viable', 'minimum', 'proposal', 'universal', 'onboarding', 'analytics',
  'iterations', 'sales', 'key', 'code', 'codebase',
  'integration', 'integrations', 'cycles', 'cycle', 'marketing', 'end', 'ive',
  'considerations', 'after', 'at', 'i', 've', "i've",
  'creating', 'during', 'through', 'once', 'whether', 'meeting', 'meetings',
  'communication', 'visual', 'interaction', 'engine', 'front-end', 'backend',
  'responsive', 'interactive', 'continuously', 'revisit', 'targeted',
  'functional', 'based', 'test', 'testing', 'validation', 'implementation',
  'plan', 'planning', 'project', 'projects', 'response', 'responsive',
  'map', 'core', 'converts', 'convert', 'accessible', 'gps-enabled', 'hold',
  'lock', 'monitor', 'track', 'compile', 'patches', 'patch', 'maintenance',
  'maintain', 'type', 'types', 'work', 'worked', 'working',
  'county-to-county', 'roadmap', 'wireframe', 'mockup', 'auth', 'authn',
  'sign-off', 'signoff', 'review', 'monitoring', 'reporting', 'tracking',
  'usage', 'soft', 'hard', 'full', 'final', 'initial', 'success', 'market',
  'competitive', 'security', 'unit', 'data', 'performance', 'feedback',
  'feature', 'stakeholder', 'sign', 'reviewer', 'improvement', 'refinement',
  'iteration', 'launch', 'release', 'rollout', 'soft', 'user', 'product',
  'accept', 'approve', 'confirm', 'verify', 'validate', 'establish', 'assign',
  'identify', 'incorporate', 'integrate', 'configure', 'implement', 'analyze',
  'assess', 'review', 'collect', 'gather', 'compile', 'monitor', 'track',
  'lock', 'hold', 'gather', 'proceed', 'complete', 'solve', 'provide',
  'week', 'weeks', 'day', 'days', 'month', 'months', 'year', 'years', 'quarter',
  'quarters', 'weekday', 'weekend', 'hour', 'hours', 'minute', 'minutes', 'monday',
  'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'january',
  'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september',
  'october', 'november', 'december', 'q1', 'q2', 'q3', 'q4', 'timeline', 'milestone',
  'milestones', 'schedule', 'deadline', 'deadlines', 'sprint', 'cycle',

  // Project phases and document structure
  'phase', 'phases', 'discovery', 'research', 'planning', 'design', 'development',
  'testing', 'qa', 'launch', 'launches', 'deployment', 'deploy', 'release', 'releases',
  'rollout', 'summary', 'overview', 'background', 'introduction', 'conclusion',
  'appendix', 'notes', 'note', 'question', 'questions', 'answer', 'answers', 'option',
  'options', 'example', 'examples', 'detail', 'details', 'section', 'sections',
  'chapter', 'chapters', 'version', 'versions', 'update', 'updates', 'change',
  'changes', 'improvement', 'improvements', 'list', 'lists', 'table', 'tables',
  'figure', 'figures', 'step', 'steps', 'task', 'tasks', 'item', 'items', 'stage',
  'stages', 'part', 'parts', 'scope', 'goal', 'goals', 'objective', 'objectives',
  'requirement', 'requirements', 'specification', 'specifications', 'acceptance',

  // Business vocabulary
  'client', 'clients', 'customer', 'customers', 'company', 'companies', 'team',
  'teams', 'user', 'users', 'stakeholder', 'stakeholders', 'partner', 'partners',
  'broker', 'brokers', 'investor', 'investors', 'vendor', 'vendors', 'partner',
  'agency', 'agency', 'consultant', 'consultants', 'process', 'processes',
  'strategy', 'strategies', 'approach', 'approaches', 'method', 'methods',
  'practice', 'practices', 'standard', 'standards', 'procedure', 'procedures',
  'principle', 'principles', 'value', 'values', 'benefit', 'benefits', 'service',
  'services', 'support', 'product', 'products', 'feature', 'features', 'platform',
  'solution', 'solutions', 'problem', 'problems', 'review', 'reviews', 'feedback',
  'result', 'results', 'model', 'models', 'tool', 'tools', 'library', 'framework',
  'interface', 'interfaces', 'workflow', 'workflows', 'configuration', 'settings',
  'structure', 'structures', 'format', 'formats', 'template', 'templates',
  'reference', 'references', 'resource', 'resources', 'content', 'data', 'system',
  'systems', 'infrastructure', 'architecture', 'component', 'components',

  // Money and commercial
  'price', 'prices', 'pricing', 'cost', 'costs', 'payment', 'payments', 'total',
  'totals', 'monthly', 'annual', 'yearly', 'quarterly', 'budget', 'budgets',
  'revenue', 'profit', 'margin', 'rate', 'rates', 'fee', 'fees', 'invoice',
  'subscription', 'sponsorship', 'tier', 'tiers', 'package', 'packages',
  'discount', 'discounts', 'investment', 'investments', 'value',

  // Legal and administrative
  'agreement', 'agreements', 'contract', 'contracts', 'policy', 'policies',
  'terms', 'conditions', 'requirement', 'requirements', 'legal', 'compliance',
  'confidentiality', 'nda', 'license', 'licenses', 'consent', 'permissions',

  // Technology
  'gis', 'mvp', 'api', 'apis', 'saas', 'react', 'android', 'ios', 'web', 'app',
  'apps', 'mobile', 'desktop', 'cloud', 'server', 'servers', 'database', 'databases',
  'frontend', 'back-end', 'backend', 'full-stack', 'open-source', 'linux', 'windows',
  'macos', 'chrome', 'safari', 'firefox', 'json', 'xml', 'csv', 'pdf', 'html',
  'css', 'sql', 'http', 'https', 'url', 'urls', 'dashboard', 'widget', 'widgets',
  'toolkit', 'stack', 'codebase', 'repository', 'endpoint', 'endpoints',

  // Domain vocabulary for land and property documents
  'zoning', 'parcel', 'parcels', 'county', 'counties', 'zoning-code', 'plat',
  'plats', 'acre', 'acres', 'hectare', 'hectares', 'lot', 'lots', 'deed',
  'property', 'properties', 'real-estate', 'listing', 'listings', 'brokerage',
  'mls', 'subdivision', 'township', 'municipality', 'borough', 'precinct',

  // Ordinary verbs that get capitalised at the start of a line
  'ensure', 'conduct', 'define', 'implement', 'validate', 'iteration', 'focus',
  'create', 'develop', 'finalize', 'perform', 'begin', 'continue', 'collect',
  'build', 'start', 'provide', 'set', 'present', 'use', 'make', 'offer', 'allow',
  'include', 'analyze', 'establish', 'choose', 'enable', 'refine', 'address',
  'future', 'manual', 'real', 'write', 'written', 'thank', 'why', 'what', 'which',
  'who', 'where', 'when', 'how', 'why', 'our', 'your', 'their', 'this', 'that',
  'these', 'those', 'there', 'here', 'and', 'or', 'but', 'for', 'with', 'from',
  'the', 'a', 'an', 'we', 'you', 'they', 'it', 'its', 'is', 'are', 'was', 'were',
  'be', 'been', 'being', 'will', 'would', 'can', 'could', 'may', 'might', 'must',
  'shall', 'should', 'not', 'no', 'all', 'any', 'some', 'each', 'every', 'both',
  'more', 'most', 'less', 'than', 'then', 'also', 'however', 'therefore', 'thus',
  'first', 'second', 'third', 'fourth', 'fifth', 'last', 'next', 'previous',
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
]);

/**
 * Words that must never be treated as generic, because they are identifying on
 * their own even though they look like ordinary words. "Johnson" is a surname and
 * a county; "Marion" is a county and a first name.
 */
const NEVER_GENERIC = new Set([
  'johnson', 'marion', 'hamilton', 'hancock', 'hendricks', 'boone', 'shelby',
  'morgan', 'washington', 'jefferson', 'jackson', 'madison', 'franklin', 'lincoln',
]);

function isGenericWord (value) {
  if (typeof value !== 'string') return false;
  // A document may use a straight apostrophe or a typographic one. They are
  // the same word, so the lookup treats them the same.
  const lower = value
    .replace(/\u2019/gu, "'")
    .toLocaleLowerCase('en-US');
  if (NEVER_GENERIC.has(lower)) return false;
  return GENERIC_WORDS.has(lower);
}

module.exports = {
  GENERIC_WORDS,
  NEVER_GENERIC,
  isGenericWord,
};
