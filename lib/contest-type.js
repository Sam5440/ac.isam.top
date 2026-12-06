/**
 * 比赛类型推导（纯函数，client/server 通用）。
 *
 * - AtCoder：按 kenkoooo 比赛号前缀（abc/arc/agc…）
 * - Codeforces：按比赛名中的 Division 标注（Div. 1+2、Div. 1…4）
 * - 洛谷：按比赛名区分月赛 / 入门赛 / 团队公开赛 / 其他
 */

export const CONTEST_TYPES = [
  { id: 'abc', label: 'ABC', platform: 'atcoder', desc: 'AtCoder Beginner Contest' },
  { id: 'arc', label: 'ARC', platform: 'atcoder', desc: 'AtCoder Regular Contest' },
  { id: 'agc', label: 'AGC', platform: 'atcoder', desc: 'AtCoder Grand Contest' },
  { id: 'atcoder-other', label: 'AtCoder 其他', platform: 'atcoder', desc: 'APC / AHC 等其它 AtCoder 赛事' },
  { id: 'div1', label: 'Div. 1', platform: 'codeforces', desc: 'Codeforces Div. 1' },
  { id: 'div2', label: 'Div. 2', platform: 'codeforces', desc: 'Codeforces Div. 2' },
  { id: 'div3', label: 'Div. 3', platform: 'codeforces', desc: 'Codeforces Div. 3' },
  { id: 'div4', label: 'Div. 4', platform: 'codeforces', desc: 'Codeforces Div. 4' },
  { id: 'div12', label: 'Div. 1+2', platform: 'codeforces', desc: 'Codeforces Div. 1 + Div. 2 合并' },
  { id: 'nc-weekly', label: '牛客周赛', platform: 'nowcoder', desc: '牛客周赛 Round' },
  { id: 'nc-xiaobai', label: '小白月赛', platform: 'nowcoder', desc: '牛客小白月赛' },
  { id: 'nc-practice', label: '练习赛', platform: 'nowcoder', desc: '牛客练习赛' },
  { id: 'nc-challenge', label: '挑战赛', platform: 'nowcoder', desc: '牛客挑战赛' },
  { id: 'nc-other', label: '牛客其他', platform: 'nowcoder', desc: '牛客集训派对 / 娱乐赛等官方赛事' },
  { id: 'gym-school', label: 'Gym 学校赛', platform: 'cf-gyms', desc: 'Official School Contest' },
  { id: 'gym-icpc', label: 'Gym ICPC', platform: 'cf-gyms', desc: 'Official ACM-ICPC Contest' },
  { id: 'gym-opencup', label: 'Gym Opencup', platform: 'cf-gyms', desc: 'Opencup Contest' },
  { id: 'gym-championship', label: 'Gym 锦标赛', platform: 'cf-gyms', desc: 'School/University/City/Region Championship' },
  { id: 'gym-camp', label: 'Gym 训练营', platform: 'cf-gyms', desc: 'Training Camp Contest' },
  { id: 'gym-personal', label: 'Gym 个人国际赛', platform: 'cf-gyms', desc: 'Official International Personal Contest' },
  { id: 'gym-training', label: 'Gym 训练赛', platform: 'cf-gyms', desc: 'Training Contest' },
  { id: 'gym-other', label: 'Gym 其他', platform: 'cf-gyms', desc: '其它 Gym 场次' },
  { id: 'lg-monthly', label: '洛谷月赛', platform: 'luogu', desc: '洛谷官方月赛 / LGR' },
  { id: 'lg-beginner', label: '洛谷入门赛', platform: 'luogu', desc: '洛谷入门赛 / 基础赛' },
  { id: 'lg-team', label: '洛谷团队赛', platform: 'luogu', desc: '团队公开赛 / 重现赛 / 镜像赛' },
  { id: 'lg-other', label: '洛谷其他', platform: 'luogu', desc: '其它洛谷公开比赛' },
  { id: 'other', label: 'CF 其他', platform: 'codeforces', desc: '其它正式赛 / 联赛' },
  { id: 'private', label: '私有化', platform: 'private', desc: '端到端加密的私有比赛（密文入库，浏览器内解密）' },
];

const CF_DIV = (re) => ({
  re,
  id: null, // filled below
});

function cfType(name) {
  const n = String(name);
  if (/div\.?\s*1\s*[\+&]\s*div\.?\s*2|div\s*1\s*\+\s*2/i.test(n)) return 'div12';
  if (/div\.?\s*[^0-9]{0,3}1(?!\d)/i.test(n) && !/div\.?\s*1[0-9]/i.test(n)) return 'div1';
  if (/div\.?\s*2/i.test(n)) return 'div2';
  if (/div\.?\s*3/i.test(n)) return 'div3';
  if (/div\.?\s*4/i.test(n)) return 'div4';
  return 'other';
}

/** 牛客官方赛事名 → 类型（周赛 / 小白月赛 / 练习赛 / 挑战赛 / 其他）。 */
function ncType(name) {
  const n = String(name);
  if (/周赛/i.test(n)) return 'nc-weekly';
  if (/小白月赛|月赛/i.test(n)) return 'nc-xiaobai';
  if (/练习赛/i.test(n)) return 'nc-practice';
  if (/挑战赛/i.test(n)) return 'nc-challenge';
  return 'nc-other';
}

/** CF Gym 场次 → 类型（gym 页的 contestType 元数据映射）。 */
function gymType(contest) {
  const map = {
    'Official School Contest': 'gym-school',
    'Official ACM-ICPC Contest': 'gym-icpc',
    'Opencup Contest': 'gym-opencup',
    'School/University/City/Region Championship': 'gym-championship',
    'Training Camp Contest': 'gym-camp',
    'Official International Personal Contest': 'gym-personal',
    'Training Contest': 'gym-training',
  };
  return map[contest.contestType] ?? 'gym-other';
}

/** 洛谷公开赛名 → 类型（月赛 / 入门赛 / 团队公开赛 / 其他）。 */
function lgType(name) {
  const n = String(name);
  if (/月赛|LGR/i.test(n)) return 'lg-monthly';
  if (/入门赛|基础赛|Div\.?\s*[34]/i.test(n)) return 'lg-beginner';
  if (/团队|公开赛|重现赛|Unofficial|Mirror|GDOI|联合/i.test(n)) return 'lg-team';
  return 'lg-other';
}

export function contestType(contest) {
  const { platform, id, title } = contest;
  if (platform === 'private') return 'private';
  if (platform === 'atcoder') {
    const m = /^(abc|arc|agc|apc|ahc)\d+/.exec(String(id));
    const t = m ? m[1] : 'abc';
    if (t === 'abc' || t === 'arc' || t === 'agc') return t;
    // APC/AHC 走独立类型,避免错挂 platform:codeforces 的「CF 其他」
    return 'atcoder-other';
  }
  if (platform === 'nowcoder') return ncType(title);
  if (platform === 'luogu') return lgType(title);
  if (platform === 'cf-gyms') return gymType(contest);
  return cfType(title);
}

export function contestTypeLabel(type) {
  return CONTEST_TYPES.find((t) => t.id === type)?.label ?? type;
}
