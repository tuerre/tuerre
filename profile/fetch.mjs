// Reads public data from the GitHub GraphQL API and writes profile/data/github.json.
// Needs GITHUB_TOKEN. Without a token it prints a message and exits cleanly.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(await readFile(join(root, 'profile/config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('GITHUB_TOKEN is not set: skipping the fetch. render.mjs will use sample data.');
  process.exit(0);
}

async function gql(query, variables = {}) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(json.errors.map((e) => e.message).join('; '));
  return json.data;
}

try {
  const login = config.username;

  // 1) account basics, repositories (stars + languages), counters
  const base = await gql(
    `query($login:String!){
      user(login:$login){
        createdAt
        followers{ totalCount }
        pullRequests{ totalCount }
        issues{ totalCount }
        repositories(ownerAffiliations:OWNER, isFork:false, first:100, orderBy:{field:PUSHED_AT, direction:DESC}){
          totalCount
          nodes{
            stargazerCount
            languages(first:10, orderBy:{field:SIZE, direction:DESC}){ edges{ size node{ name color } } }
          }
        }
      }
    }`,
    { login },
  );
  const user = base.user;
  const repos = user.repositories.nodes;
  const stars = repos.reduce((n, r) => n + r.stargazerCount, 0);
  const langMap = new Map();
  for (const r of repos)
    for (const e of r.languages.edges) {
      const cur = langMap.get(e.node.name) ?? { name: e.node.name, color: e.node.color, size: 0 };
      cur.size += e.size;
      langMap.set(e.node.name, cur);
    }
  const languages = [...langMap.values()].sort((a, b) => b.size - a.size);

  // 2) contributions, one query per calendar year since the account was created
  const startYear = new Date(user.createdAt).getUTCFullYear();
  const endYear = new Date().getUTCFullYear();
  const days = new Map();
  let commits = 0;
  let prs = 0;
  let issues = 0;
  for (let y = startYear; y <= endYear; y++) {
    const from = `${y}-01-01T00:00:00Z`;
    const to = `${y}-12-31T23:59:59Z`;
    const data = await gql(
      `query($login:String!,$from:DateTime!,$to:DateTime!){
        user(login:$login){
          contributionsCollection(from:$from, to:$to){
            totalCommitContributions
            totalPullRequestContributions
            totalIssueContributions
            contributionCalendar{ weeks{ contributionDays{ date contributionCount } } }
          }
        }
      }`,
      { login, from, to },
    );
    const c = data.user.contributionsCollection;
    commits += c.totalCommitContributions;
    prs += c.totalPullRequestContributions;
    issues += c.totalIssueContributions;
    for (const w of c.contributionCalendar.weeks)
      for (const d of w.contributionDays) days.set(d.date, d.contributionCount);
  }
  const calendar = [...days.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, count]) => ({ date, count }));

  const out = {
    fetchedAt: new Date().toISOString(),
    login,
    followers: user.followers.totalCount,
    commits,
    pullRequests: Math.max(prs, user.pullRequests.totalCount),
    issues: Math.max(issues, user.issues.totalCount),
    stars,
    repos: user.repositories.totalCount,
    languages,
    calendar,
  };
  await mkdir(join(root, 'profile/data'), { recursive: true });
  await writeFile(join(root, 'profile/data/github.json'), JSON.stringify(out, null, 2));
  console.log(`Saved profile/data/github.json (${calendar.length} days, ${languages.length} languages).`);
} catch (err) {
  // Fail loudly so the workflow stops and the cards already in the repo are not replaced by sample data.
  console.error(`Fetch failed: ${err.message}`);
  process.exit(1);
}
