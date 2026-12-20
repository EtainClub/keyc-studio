// 서버와 편집기가 함께 사용하는 가격표와 배치 규칙.
export const THEMES = ['cozy@1'];
export const SIZE = 9;
export const REACH = 15;
export const CATALOG = {};
export const STARTER_KIT = {};

function add(category, rows) {
  for (const [key, ko, en, price, starter = false] of rows) {
    const id = key + '@1';
    const slots = key === 'shelf-3' ? 3 : category === 'display' ? 1 : 0;
    const surface = category === 'surface' ? 'room' : category === 'wall' || key === 'frame-wood' ? 'wall' : 'floor';
    const footprint = ['bed-cozy', 'sofa-pink', 'piano-toy'].includes(key) ? [2, 1] : [1, 1];
    CATALOG[id] = { id, category, surface, slots, footprint, price, ko, en, source: starter ? 'starter' : 'shop' };
    if (starter) STARTER_KIT[id] = 1;
  }
}
add('display', [
  ['pedestal-1','작품 받침대','Pedestal',40,true],
  ['frame-wood','나무 액자','Wood frame',40,true],
  ['shelf-3','3단 진열장','Triple showcase',120],
]);
add('furniture', [
  ['desk-wood','나무 책상','Wood desk',60,true],
  ['chair-wood','분홍 의자','Pink chair',50,true],
  ['bed-cozy','포근한 침대','Cozy bed',100],
  ['sofa-pink','딸기 소파','Strawberry sofa',90],
  ['piano-toy','꼬마 피아노','Toy piano',120],
  ['bookcase-low','낮은 책장','Bookcase',70],
  ['armchair-round','보라 안락의자','Lilac chair',65],
  ['stool-mushroom','버섯 의자','Mushroom stool',50],
  ['table-round','둥근 탁자','Round table',60],
  ['dresser-pastel','민트 서랍장','Mint dresser',80],
  ['toybox','장난감 상자','Toy box',55],
  ['floor-lamp','노란 스탠드','Floor lamp',50,true],
  ['beanbag','구름 빈백','Cloud beanbag',55],
  ['easel','그림 이젤','Easel',65],
]);
add('decor', [
  ['plant-pot','초록 화분','House plant',20,true],
  ['rug-round-pink','솜사탕 러그','Pink rug',20,true],
  ['rug-star','별 러그','Star rug',25],
  ['cushion-heart','하트 쿠션','Heart cushion',15],
  ['cushion-keycap','키캡 쿠션','Keycap cushion',20,true],
  ['teddy-bear','리본 곰돌이','Teddy bear',30],
  ['bunny-plush','토끼 인형','Plush bunny',30,true],
  ['ball-beach','비치볼','Beach ball',15],
  ['blocks-stack','색색 블록','Blocks',15],
  ['cactus-pot','꽃 선인장','Cactus',20],
  ['flower-vase','꽃병','Flower vase',20],
  ['books-pile','그림책','Picture books',15,true],
  ['robot-toy','꼬마 로봇','Toy robot',35],
  ['drum-toy','장난감 북','Toy drum',30],
  ['fishbowl','금붕어 어항','Fishbowl',40],
]);
add('wall', [
  ['window-cozy','네모 창문','Square window',40,true],
  ['clock-round','벽시계','Clock',25],
  ['poster-star','별 포스터','Star poster',20],
  ['poster-music','음표 포스터','Music poster',20,true],
  ['garland-flag','깃발 가랜드','Bunting',25,true],
  ['shelf-wall','벽 선반','Wall shelf',40],
  ['mirror-round','동그란 거울','Mirror',30],
  ['corkboard','메모판','Memo board',25],
  ['window-arch','아치 창문','Arch window',50],
  ['lights-string','반짝 전구','Fairy lights',35],
  ['rainbow-wall','구름 무지개','Rainbow',30],
]);
add('surface', [
  ['wall-cozy','분홍 물방울','Pink dots',0,true],
  ['floor-cozy','꿀빛 마루','Honey wood',0,true],
  ['wall-stripe-mint','민트 줄무늬','Mint stripes',60],
  ['wall-star-lavender','보랏빛 별밤','Starry night',80],
  ['wall-check-yellow','레몬 체크','Lemon checks',65],
  ['wall-brick-cream','크림 벽돌','Cream bricks',70],
  ['floor-tile-checker','딸기 타일','Pink tiles',60],
  ['floor-carpet-blue','하늘 카펫','Blue carpet',60],
  ['floor-wood-dark','초콜릿 마루','Dark wood',75],
  ['floor-grass','잔디밭','Meadow',80],
]);

export const isRug = p => p.itemId.startsWith('rug-');
export const isSmall = p => CATALOG[p.itemId]?.category === 'decor' && !isRug(p);
export const tableHeight = p => ({ 'desk-wood@1': 18, 'table-round@1': 16, 'dresser-pastel@1': 28 })[p.itemId] || 0;

export function span(p) {
  if (p.surface !== 'floor') return [2, 1];
  const [w, h] = CATALOG[p.itemId].footprint;
  return p.rot ? [h, w] : [w, h];
}
export function fits(p, others) {
  const [w, h] = span(p);
  const { x, y } = p;
  if (x < 0 || y < 0 || x+w > SIZE || y+h > (p.surface === 'floor' ? SIZE : 3)) return false;
  if (p.surface === 'floor' && x+w+y+h > REACH) return false;
  return !others.some(q => {
    if (p.pid === q.pid || p.surface !== q.surface || isRug(p) !== isRug(q)) return false;
    if ((tableHeight(p) && isSmall(q)) || (tableHeight(q) && isSmall(p))) return false;
    const [a,b] = span(q);
    return x < q.x+a && x+w > q.x && y < q.y+b && y+h > q.y;
  });
}
