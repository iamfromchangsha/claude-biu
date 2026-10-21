// Verify the image URLs referenced by the published README resolve on GitHub.
const { execFileSync } = require('child_process');

const gh = (args) => execFileSync('gh', ['api', '--hostname', 'github.com', ...args], { encoding: 'utf8' });

// pull the README straight from raw.githubusercontent (the contents API is flaky here)
const readme = execFileSync('powershell', [
  '-NoProfile', '-Command',
  "(Invoke-WebRequest 'https://raw.githubusercontent.com/iamfromchangsha/claude-biu/main/README.md' -UseBasicParsing).Content",
], { encoding: 'utf8' });

const refs = [...readme.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)].map((m) => m[1]);
console.log('image references:', refs.length);
let bad = 0;
for (const r of refs) {
  const url = `https://raw.githubusercontent.com/iamfromchangsha/claude-biu/main/${r}`;
  let code = 0, size = 0;
  try {
    const res = execFileSync('powershell', [
      '-NoProfile', '-Command',
      `$r = Invoke-WebRequest '${url}' -UseBasicParsing -TimeoutSec 20; "$($r.StatusCode) $($r.RawContentLength)"`,
    ], { encoding: 'utf8' }).trim();
    [code, size] = res.split(' ').map(Number);
  } catch (e) { code = 0; }
  if (code !== 200) bad++;
  console.log(`  ${code === 200 ? 'OK  ' : 'FAIL'} ${r}  ${code}  ${(size / 1024).toFixed(0)} KB`);
}
console.log(bad === 0 ? '=> 全部图片可达' : `=> ${bad} 张不可达`);

const commits = JSON.parse(gh(['repos/iamfromchangsha/claude-biu/commits']));
console.log('latest commit:', commits[0].sha.slice(0, 8), commits[0].commit.message.split('\n')[0]);
