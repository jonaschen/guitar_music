/** How to write each length (PBI-13f). A test reads every line with the jianpu parser, so the table cannot drift from it. */
export type LengthRow={/** What is heard. */sung:string;write:string;beats:number};
const row=(sung:string,write:string,beats:number):LengthRow=>({sung,write,beats});

export const LENGTH_TABLE:{title:string;rows:LengthRow[]}[]=[
  {title:'一個音的拍長',rows:[
    row('¼ 拍','5__',.25),row('半拍','5_',.5),row('¾ 拍','5_.',.75),row('1 拍','5',1),row('1¼ 拍','5 -__',1.25),row('1½ 拍','5.',1.5),
    row('1¾ 拍','5. -__',1.75),row('2 拍','5 -',2),row('2½ 拍','5. -',2.5),row('3 拍','5 - -',3),row('3½ 拍','5 - - -_',3.5),row('4 拍','5 - - -',4),
    row('休止半拍','0_',.5),row('休止 1 拍','0',1),row('休止 2 拍','0 -',2)]},
  {title:'湊滿 1 拍',rows:[
    row('兩個音一樣長','5_ 6_',1),row('長短（¾＋¼）','5_. 6__',1),row('短長（¼＋¾）','5__ 6_.',1),row('四個音一樣長',"5__ 6__ 7__ 1'__",1),
    row('一長兩短','5_ 6__ 7__',1),row('兩短一長','5__ 6__ 7_',1),row('短長短','5__ 6_ 7__',1),
    row('後半拍才進來','0_ 5_',1),row('前半拍唱、後半拍停','5_ 0_',1)]},
  {title:'湊滿 2 拍',rows:[
    row('1½＋½','5. 6_',2),row('½＋1½','5_ 6.',2),row('切分（½＋1＋½）','5_ 6 7_',2),row('1½＋兩個 ¼','5. 6__ 7__',2),row('休半拍再唱 1½','0_ 5.',2)]},
  {title:'三連音',rows:[
    row('三個音平分 1 拍','(5_ 6_ 7_)',1),row('三個音平分半拍','(5__ 6__ 7__)',.5),row('三個音平分 2 拍','(5 6 7)',2),
    row('六個音平分 1 拍',"(5__ 6__ 7__) (1'__ 7__ 6__)",1),row('第一個音不唱','(0_ 6_ 7_)',1),row('中間不唱','(5_ 0_ 7_)',1),
    row('最後一個音再拖 1 拍','(5_ 6_ 7_) -',2),row('一長一短（搖擺感）','(5 6_)',1),row('一短一長','(5_ 6)',1)]},
  {title:'填滿 4 拍的例子',rows:[
    row('半拍、三連音、長音',"5_ 6_ (5_ 6_ 7_) 1' -",4),row('兩組三連音加長音',"(5_ 6_ 7_) (5_ 6_ 7_) 1' -",4),
    row('兩組搖擺加長音','(5 6_) (5 6_) 5 -',4),row('切分加長音','5_ 6 5_ 3 -',4),row('從前一節拖半拍過來','-_ 5_ 6 5 -',4)]},
];

export const WRITING_MISTAKES:{wrong:string;right:string;why:string}[]=[
  {wrong:'56',right:'5 6',why:'音和音之間要空格'},
  {wrong:'5-',right:'5 -',why:'- 前面也要空格'},
  {wrong:"5_'",right:"5'_",why:'先高低八度，再加底線'},
  {wrong:'5._',right:'5_.',why:'先底線，再加附點'},
  {wrong:'5#',right:'#5',why:'升降寫在數字前面'},
  {wrong:'(5_ 6_)',right:'(5 6_)',why:'三連音的括號要放 3 個音，或一長一短'},
  {wrong:'(5_ - 7_)',right:'(5 7_)',why:'括號裡不能用 -，拖長就寫長的音'},
];
