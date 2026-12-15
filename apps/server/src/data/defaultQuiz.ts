export interface DefaultQuizSeed {
  category: string;
  question: string;
  options: [string, string, string, string];
  answerIndex: number;
}

export const DEFAULT_QUIZ_QUESTIONS: DefaultQuizSeed[] = [
  { category: '科学', question: '太阳系中体积最大的行星是哪一颗？', options: ['土星', '木星', '天王星', '海王星'], answerIndex: 1 },
  { category: '科学', question: '声音在以下哪种介质中传播速度最快？', options: ['空气', '水', '钢铁', '真空'], answerIndex: 2 },
  { category: '科学', question: '人类体内含量最多的化学元素是？', options: ['碳', '氢', '氧', '氮'], answerIndex: 2 },
  { category: '科学', question: '标准大气压下，纯水的沸点是多少摄氏度？', options: ['90℃', '98℃', '100℃', '105℃'], answerIndex: 2 },
  { category: '科学', question: '“光年”是什么物理量的单位？', options: ['时间', '距离', '速度', '亮度'], answerIndex: 1 },
  { category: '科学', question: '植物进行光合作用的主要场所是细胞中的？', options: ['线粒体', '叶绿体', '液泡', '细胞核'], answerIndex: 1 },
  { category: '地理', question: '世界上面积最大的淡水湖是？', options: ['贝加尔湖', '苏必利尔湖', '青海湖', '维多利亚湖'], answerIndex: 1 },
  { category: '地理', question: '中国最长的河流是？', options: ['黄河', '珠江', '长江', '黑龙江'], answerIndex: 2 },
  { category: '地理', question: '被称为“千湖之国”的是哪个国家？', options: ['挪威', '芬兰', '瑞士', '加拿大'], answerIndex: 1 },
  { category: '地理', question: '世界上海拔最高的高原是？', options: ['巴西高原', '德干高原', '青藏高原', '云贵高原'], answerIndex: 2 },
  { category: '历史', question: '中国历史上第一个大一统王朝是？', options: ['夏朝', '周朝', '秦朝', '汉朝'], answerIndex: 2 },
  { category: '历史', question: '“草船借箭”的故事出自哪部名著？', options: ['水浒传', '三国演义', '西游记', '封神演义'], answerIndex: 1 },
  { category: '历史', question: '活字印刷术是由北宋哪位发明家发明的？', options: ['蔡伦', '毕昇', '张衡', '祖冲之'], answerIndex: 1 },
  { category: '历史', question: '古代“丝绸之路”的起点长安对应今天的哪座城市？', options: ['洛阳', '西安', '开封', '南京'], answerIndex: 1 },
  { category: '生活', question: '国际象棋棋盘总共有多少个格子？', options: ['49 个', '64 个', '81 个', '100 个'], answerIndex: 1 },
  { category: '生活', question: '中国象棋棋盘上“楚河汉界”两边各有多少个交叉点？', options: ['36 个', '45 个', '50 个', '64 个'], answerIndex: 1 },
  { category: '生活', question: '普通扑克牌去掉大小王后共有多少张？', options: ['48 张', '50 张', '52 张', '54 张'], answerIndex: 2 },
  { category: '生活', question: 'HTTP 状态码 404 通常表示什么意思？', options: ['服务器内部错误', '未找到资源', '需要身份验证', '请求过于频繁'], answerIndex: 1 },
  { category: '生活', question: '在 RGB 三原色中，红光 + 绿光混合会得到什么颜色？', options: ['紫色', '青色', '黄色', '白色'], answerIndex: 2 },
  { category: '生活', question: '一天 24 小时里，时针和分针大约重合多少次？', options: ['12 次', '22 次', '24 次', '48 次'], answerIndex: 1 },
  { category: '数码', question: 'NAS 最核心的全称含义是？', options: ['网络附加存储', '新型智能路由', '本地加速服务', '多端应用商城'], answerIndex: 0 },
  { category: '数码', question: 'Docker 容器最常用于解决什么问题？', options: ['提升显示器刷新率', '应用与环境隔离打包部署', '修复硬盘坏道', '提高 Wi-Fi 信号强度'], answerIndex: 1 },
  { category: '数码', question: '1 KB 在计算机二进制传统换算中等于多少字节？', options: ['1000', '1024', '512', '2048'], answerIndex: 1 },
  { category: '数码', question: 'PWA 应用为了支持手机端离线缓存，依赖的核心浏览器技术是？', options: ['WebGL', 'Service Worker', 'WebRTC', 'Canvas 2D'], answerIndex: 1 },
  { category: '趣味', question: '什么东西越洗越脏，不洗反而干净？', options: ['衣服', '水', '肥皂', '毛巾'], answerIndex: 1 },
  { category: '趣味', question: '一只蜗牛在 10 米深的井底，白天爬 3 米晚上滑 2 米，第几天能爬出井口？', options: ['第 7 天', '第 8 天', '第 9 天', '第 10 天'], answerIndex: 1 },
  { category: '趣味', question: '以下哪项运动每队场上正式比赛人数最少？', options: ['足球', '篮球', '排球', '棒球'], answerIndex: 1 },
  { category: '趣味', question: '猫头鹰的头部最多大约能旋转多少度？', options: ['90°', '180°', '270°', '360°'], answerIndex: 2 },
  { category: '趣味', question: '“岁寒三友”指的是松、竹和什么？', options: ['兰', '菊', '梅', '荷'], answerIndex: 2 },
  { category: '趣味', question: '以下哪种水果其实在植物学上属于浆果？', options: ['草莓', '香蕉', '苹果', '桃子'], answerIndex: 1 },
  { category: '文化', question: '“但愿人长久，千里共婵娟”中的“婵娟”指的是？', options: ['美女', '月亮', '故乡', '美酒'], answerIndex: 1 },
  { category: '文化', question: '世界上使用母语人数最多的语言是？', options: ['英语', '西班牙语', '汉语', '印地语'], answerIndex: 2 },
];
