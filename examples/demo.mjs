// Fictional, deliberately undated stories. No network or credentials.
export const demo = {
  feeds: [
    { id: 'orbit', name: '示例天文台', url: 'https://orbit.example.org/rss' },
    { id: 'city', name: '示例城报', url: 'https://city.example.org/rss' },
  ],
  async load(url) {
    const stories = url.includes('orbit.') ? [
      ['roof', '屋顶望远镜重新开放', '本周五起，参观者可以在夜间观测月球环形山。'],
      ['lens', '小小镜片实验室招募志愿者', '实验室将提供研磨工具和安全培训。'],
    ] : [
      ['books', '旧车站开了一家夜间图书馆', '候车厅改成了阅览室，旧站钟仍然准点报时。'],
      ['films', '河岸露天电影季公布片单', '开幕周的三场放映都配有现场乐队。'],
    ];
    const xml = stories.map(([slug, title, description]) => '<item><title>' + title +
      '</title><link>/' + slug + '</link><description>' + description + '</description></item>').join('');
    return { url, xml: '<rss><channel>' + xml + '</channel></rss>' };
  },
};
