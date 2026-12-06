// 场景词根包：每个二级场景 = 20 个风格词 + 10 个质量词
// 数据来源：场景&风格&质量词根表(1).xlsx 的 P0 场景

export const SCENES = [
  {
    id: 'mug-white',
    level1: '电商商品主图',
    level2: '白底主图',
    p0: true,
    example: '白色陶瓷马克杯',
    styleWords: [
      '简约高级', '干净极简', '商务质感', '写实摄影', '高清棚拍',
      '光影柔和', '色彩还原', '产品特写', '中性色调', '专业影棚',
      '质感细腻', '真实还原', '商业摄影', '规整构图', '高级灰调',
      '清晰锐利', '自然柔光', '纯色背景', '精致细节', '低饱和度'
    ],
    qualityWords: [
      '8K 超清', '纯白背景', '无水印', '主体居中', '高分辨率',
      '无损画质', '色彩准确', '无畸变', '边缘清晰', '可商用授权'
    ]
  },
  {
    id: 'mug-scene',
    level1: '电商商品主图',
    level2: '场景化主图',
    p0: true,
    example: '白色陶瓷马克杯',
    styleWords: [
      'ins 家居风', '日系清新', '轻奢高级', '复古胶片', '田园自然',
      '都市通勤', '北欧简约', '法式浪漫', '国潮新中式', '赛博科技',
      '韩系温柔', '港风复古', '工业硬核', '治愈森系', '商务精英',
      '街头潮流', '暗黑高街', '奶油温柔', '侘寂风', '美式复古'
    ],
    qualityWords: [
      '4K 高清', '场景自然', '主体突出', '光影真实', '细节丰富',
      '无水印', '色彩通透', '构图和谐', '高分辨率', '可商用授权'
    ]
  },
  {
    id: 'mug-selling',
    level1: '电商商品主图',
    level2: '卖点突出主图',
    p0: true,
    example: '白色陶瓷马克杯',
    styleWords: [
      '视觉冲击', '醒目吸睛', '简约直白', '电商爆款风', '高饱和亮色',
      '科技感炫酷', '轻奢高级', '国潮喜庆', '日系元气', '韩系清新',
      '商务专业', '街头潮流', '复古港风', '治愈温柔', '暗黑酷炫',
      '奶油甜美', '工业硬朗', '法式优雅', '新中式典雅', '美式复古'
    ],
    qualityWords: [
      '高清画质', '卖点醒目', '主体清晰', '色彩鲜亮', '无冗余元素',
      '无水印', '高对比度', '分辨率达标', '边缘锐利', '可商用授权'
    ]
  }
];

// 一级场景分组（给前端做级联用）
export function sceneTree() {
  const map = new Map();
  for (const s of SCENES) {
    if (!map.has(s.level1)) map.set(s.level1, []);
    map.get(s.level1).push({ id: s.id, level2: s.level2, example: s.example });
  }
  return Array.from(map, ([level1, children]) => ({ level1, children }));
}

export function getScene(id) {
  return SCENES.find(s => s.id === id) || null;
}
