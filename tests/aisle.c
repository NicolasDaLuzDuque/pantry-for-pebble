#define main pebble_main
#include "../src/c/main.c"
#undef main
#define CHECK(x) do { if (!(x)) {fprintf(stderr,"FAIL %d: %s\n",__LINE__,#x);exit(1);} } while(0)
#define STR(k,s) dict_write_cstring(&in,MESSAGE_KEY_##k,s)
#define NUM(k,n) dict_write_uint32(&in,MESSAGE_KEY_##k,n)
#define SENT(k,s) (!strcmp(field(&out,MESSAGE_KEY_##k),s))
static DictionaryIterator in;
static void paint(void){nlabels=nstrokes=0;draw(NULL,NULL);}
static int stroke_count(int color){
  int count=0;
  for(int i=0;i<nstrokes;i++)if(strokes[i].color==color)count++;
  return count;
}
static void check_above(int title){
  CHECK(title>=0 && stroke_count(GColorGreen)>=5);
  for(int i=0;i<nstrokes;i++)if(strokes[i].color==GColorGreen) {
    GRect r=strokes[i].rect;
    CHECK(r.x>=88 && r.x+r.w<=112 && r.y+r.h<=labels[title].rect.y && paper[r.y]==GColorBlack);
  }
}
static int label(const char *s){for(int i=0;i<nlabels;i++)if(!strcmp(labels[i].text,s))return i;return -1;}
static bool active(const char *s){int i=label(s);return i>=0 && labels[i].bg==GColorWhite && labels[i].color==GColorBlack;}
// Normal clicks see the latest frame; race fixtures use raw down/up.
static void click(char *key){paint();down(NULL,key);advance(70);up(NULL,key);paint();}
static void move_key(char *key){click(key);advance(200);paint();}
#define R1 "\nb00000001\tFruit\tPear\t3"
#define R2 "\nc00000002\tFruit\tLime\t2"
#define R3 "\nc00000003\tFruit\tBerry\t1 kg"
#define R4 "\nb00000004\tBread\tBun\t"
#define ALL R1 R2 R3 R4
static void page(const char *title,const char *qty,const char *rows,const char *progress){
  memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"item");STR(Title,title);STR(Qty,qty);
  STR(Store,"Market");STR(Group,"Fruit");STR(Progress,progress);STR(Rows,rows);NUM(Token,500);
}
static void show_packet(void){receive(&in,NULL);paint();}
static void show(void){
  // Hand-authored sync pages model the companion's correlation field.
  // Actual bridge dictionaries and malformed-generation probes go straight through.
  bool fixture_tag=number(&in,MESSAGE_KEY_Seq)==ui.seq && (requested("sync") || checking_access()) &&
      !dict_find(&in,MESSAGE_KEY_Launch);
  if (fixture_tag) NUM(Launch,launch_tag?launch_tag:73);
  show_packet();
  if (fixture_tag) in.v[MESSAGE_KEY_Launch]=(Tuple){0};
}
#define A "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
#define B "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
#define C "cccccccccccccccccccccccccccccccc"
#define D "dddddddddddddddddddddddddddddddd"
#define LONG "Whole grain sourdough bread with toasted..."
#define AMOUNT "500 g (large loaf)"
static void start(bool shortTTL){
  advance(800);sync_now();page("Pear","3","trip\t0\t4" ALL,"1/5 here");
  STR(Hint,"EDIT");STR(Action,A);if(shortTTL)NUM(Token,60);
  show();sends=buzzes=0;
}
#define NEXT "\nb00000002\tFruit\tLime\t2" R3 R4
#define LAST "\nb00000003\tFruit\tBerry\t1 kg" R4
static void ack(const char *token,const char *name,const char *ref,bool shortTTL){
  STR(Hint,"EDIT");STR(Action,token);if(shortTTL)NUM(Token,60);
  STR(Undo,name);STR(Ref,ref);NUM(Buzz,1);
}
static void first(bool shortTTL){page("Lime","2","trip\t0\t3" NEXT,"2/5 here");ack(B,"Pear","trip:00000001",shortTTL);}
static void burst(bool shortTTL){start(shortTTL);click("select");advance(630);click("select");advance(630);click("select");}
static int label_count(const char *text){
  int n=0;
  for(int i=0;i<nlabels;i++) if(!strcmp(labels[i].text,text)) n++;
  return n;
}
static int pinned_heading(const char *group){
  for(int i=0;i<nlabels;i++) if(labels[i].rect.y==22 && labels[i].color==GColorCyan && !strcmp(labels[i].text,group)) {
    CHECK(labels[i].bg==GColorBlack);
    return i;
  }
  CHECK(!"first visible aisle must be pinned under the store");
  return -1;
}
static void heading_before(int heading,int title){
  CHECK(heading>=0 && title>=0 && labels[heading].color==GColorCyan && labels[heading].bg==GColorBlack);
  CHECK(labels[heading].rect.y+labels[heading].rect.h<=labels[title].rect.y);
  CHECK(labels[heading].rect.x<labels[title].rect.x);
}
static void juice_cheese(void){
  advance(700);sync_now();page("Gouda en tranches","",
    "trip\t1\t3\nb00000001\tFruit juice\tPineapple juice\t"
    "\nb00000002\tCheese\tGouda en tranches\t\nc00000003\tCheese\tParmesan cheese\t","3/6 here");
  STR(Store,"Colruyt");STR(Group,"Cheese");STR(Hint,"EDIT");STR(Action,A);show();
  CHECK(active("Gouda en tranches") && label("Select to add")>=0 && label("3 left")>=0);
  int juice=label("Pineapple juice"), gouda=label("Gouda en tranches"), parmesan=label("Parmesan cheese");
  int fruit=pinned_heading("Fruit juice"), cheese=label("Cheese");
  CHECK(labels[label("Colruyt")].rect.y+labels[label("Colruyt")].rect.h<=labels[fruit].rect.y);
  heading_before(fruit,juice);heading_before(cheese,gouda);
  CHECK(labels[juice].rect.y+labels[juice].rect.h<=labels[cheese].rect.y);
  CHECK(parmesan>gouda && labels[parmesan].rect.y>labels[gouda].rect.y);
  CHECK(label_count("Fruit juice")==1 && label_count("Cheese")==1);
}
static void mixed_trip(void){
  const char *names[]={"Pear","Rice","Soap"}, *qty[]={"3","1 kg","2 bars"};
  const char *groups[]={"Fruit","Grains","Bath"};
  for(int pos=0;pos<3;pos++) {
    char rows[192];
    snprintf(rows,sizeof rows,"trip\t%d\t3" R1 "\nb00000002\tGrains\tRice\t1 kg\nb00000003\tBath\tSoap\t2 bars",pos);
    sync_now();page(names[pos],qty[pos],rows,"0/3 here");STR(Group,groups[pos]);show();
    CHECK(aisle.count==3 && active(names[pos]) && label("3 left")>=0);
    pinned_heading(groups[0]);
    for(int i=0;i<3;i++) {
      int title=label(names[i]), amount=label(qty[i]);
      CHECK(title>=0 && amount>=0 && active(names[i])==(pos==i));
      int group=label(groups[i]);
      int next=i==2 ? -1 : label(groups[i+1]);
      CHECK(i==2 || next>=0);
      int bottom=i==2 ? 188 : labels[next].rect.y;
      heading_before(group,title);heading_before(group,amount);
      CHECK(labels[title].rect.y+labels[title].rect.h<=bottom);
      CHECK(labels[amount].rect.y+labels[amount].rect.h<=bottom);
      CHECK(label_count(groups[i])==1);
    }
  }
}
static void compact_text(void){
  #define LONG_GROUP "Bread and pastries with very long labels"
  sync_now();page(LONG,AMOUNT,"trip\t1\t3"
    "\nb00000001\tFruit\tFresh clementines\t3\nb00000002\t" LONG_GROUP "\t" LONG "\t" AMOUNT
    "\nb00000003\tBath\tSoap\t2 bars","0/3 here");STR(Group,LONG_GROUP);show();
  int fresh=label("Fresh clementines"), name=label(LONG), amount=label(AMOUNT), small_qty=label("3");
  CHECK(active(LONG) && fresh>=0 && amount>=0 && small_qty>=0 && label("View only")>=0);
  int fruit=pinned_heading("Fruit"), view_tag=label("View only"), bath=label("Bath");
  CHECK(labels[fruit].rect.x+labels[fruit].rect.w<=labels[view_tag].rect.x);
  CHECK(labels[fresh].rect.w>labels[name].rect.w); // A small quantity gives the long name more room.
  CHECK(labels[small_qty].rect.x+labels[small_qty].rect.w==labels[amount].rect.x+labels[amount].rect.w);
  CHECK(labels[name].align==GTextAlignmentLeft && labels[amount].align==GTextAlignmentRight);
  CHECK(labels[name].rect.x+labels[name].rect.w<=labels[amount].rect.x);
  CHECK(!strcmp(labels[name].font,FONT_KEY_GOTHIC_14_BOLD) && !strcmp(labels[amount].font,FONT_KEY_GOTHIC_14_BOLD));
  CHECK(labels[name].rect.h>=28 && labels[amount].rect.h>=28);
  heading_before(label(LONG_GROUP),name);heading_before(label(LONG_GROUP),amount);
  heading_before(bath,label("Soap"));
  CHECK(labels[name].rect.y+labels[name].rect.h<=labels[bath].rect.y);
  CHECK(labels[amount].rect.y+labels[amount].rect.h<=labels[bath].rect.y);
  advance(800);click("select");CHECK(SENT(Op,"sync") && SENT(Ref,""));
}
static void consistent_rows(void){
  const char *names[]={"Salt","Little green peas","White chili flakes","Crème de citron"};
  int baseline=-1;const char *font=NULL;
  for(int i=0;i<4;i++) for(int count=1;count<=3;count+=2) {
    char rows[240];
    snprintf(rows,sizeof rows,"trip\t0\t%d\nb00000001\tFruit\t%s\t%s",count,names[i],count==1?"":R2 R3);
    sync_now();page(names[i],"",rows,count==1?"2/3 here":"0/3 here");show();
    int title=label(names[i]);CHECK(active(names[i]));
    CHECK(labels[title].align==GTextAlignmentLeft && labels[title].rect.x==14);
    CHECK(paper[43]==GColorBlack && paper[44]==GColorWhite && paper[91]==GColorWhite && paper[92]!=GColorWhite);
    if(!font){font=labels[title].font;baseline=labels[title].rect.y;}
    CHECK(!strcmp(labels[title].font,font) && labels[title].rect.y==baseline);
    CHECK((label("Lime")>=0)==(count==3));
  }
}
#define R5 "\nb00000005\tDairy\tMilk\t1 L"
static void five(bool shortTTL){
  advance(800);sync_now();page("Pear","3","trip\t0\t5" ALL R5,"0/5 here");
  STR(Hint,"EDIT");STR(Action,A);if(shortTTL)NUM(Token,60);
  show();sends=buzzes=0;
}
static void skip_pending(bool shortTTL){
  five(shortTTL);click("select");advance(630);move_key("down");
  CHECK(active("Berry") && sends==1 && SENT(Ref,"trip:00000001"));
  click("select");CHECK(active("Bun") && label("Queued Berry")>=0 && label("2 pending")>=0);
  move_key("up");CHECK(active("Lime") && sends==1 && label("5 left")>=0);
  page("Lime","2","trip\t0\t4" NEXT R5,"1/5 here");ack(B,"Pear","trip:00000001",shortTTL);show();
  CHECK(active("Lime") && sends==2 && SENT(Ref,"trip:00000003") && SENT(Token,B) && buzzes==1);
  page("Bun","","trip\t1\t3\nb00000002\tFruit\tLime\t2" R4 R5,"2/5 here");STR(Group,"Bread");
  ack(C,"Berry","trip:00000003",shortTTL);show();
  CHECK(active("Lime") && label("3 left")>=0 && sends==2 && buzzes==2 && !ui.request);
  back(NULL,NULL);paint();CHECK(active("Undo Berry"));click("select");CHECK(SENT(Op,"undo") && SENT(Token,C));
}
static void shopping_counts_rows(void){
  open_trip=false;start(false);
  CHECK(active("Pear"));
  CHECK(label("4 left")>=0 && label("Market")>=0);
  click("select");
  CHECK(active("Lime") && label("4 left")>=0 && !buzzes);
  first(false);show();
  CHECK(label("3 left")>=0 && label("Got Pear")>=0 && buzzes==1);
}
static void long_store_header(void){
  open_trip=false;start(false);sync_now();page("Pear","3","trip\t0\t4" ALL,"1/5 here");
  STR(Hint,"EDIT");STR(Action,A);STR(Store,"Marché St-Gilles");show();
  int store=label("Marché St-Gilles"), count=label("4 left");
  CHECK(store>=0 && count>=0 && labels[store].rect.w>=text_width("Marché St-Gilles",FONT_KEY_GOTHIC_18_BOLD));
  CHECK(labels[store].rect.x+labels[store].rect.w<=labels[count].rect.x);
}
static void guarded_footer(void){
  open_trip=false; start(false); CHECK(label("Select to add")>=0);
  click("select");first(false);show();
  CHECK(label("Select to add")==-1 && label("Got Pear")>=0);
  back(NULL,NULL);paint();CHECK(active("Undo Pear"));
  back(NULL,NULL);paint();CHECK(label("Select to add")==-1);
  advance(500);down(NULL,"select");unsigned before=dirty;
  advance(50);CHECK(dirty>before);paint();
  CHECK(label("Select to add")>=0 && label("Got Pear")>=0);
  up(NULL,"select");paint();CHECK(sends==1 && active("Lime"));
  click("select");CHECK(sends==2 && SENT(Ref,"trip:00000002"));
  page("Berry","1 kg","trip\t0\t2" LAST,"3/5 here");ack(C,"Lime","trip:00000002",false);show();
  advance(700);down(NULL,"select");paint();up(NULL,"select");paint();
  CHECK(sends==2 && active("Berry"));
  click("select");CHECK(sends==3 && SENT(Op,"check") && SENT(Ref,"trip:00000003"));
  stop("setup");finish_recovery();advance(800);
}
static void delayed_queue_feedback(void){
  open_trip=false;start(false);click("select");
  CHECK(label("Adding Pear")>=0 && paper[195]==GColorDarkGray && !buzzes);
  advance(549);paint();CHECK(paper[195]==GColorDarkGray);
  advance(1);paint();CHECK(paper[195]==GColorYellow && label("Select to add")>=0);
  click("select");CHECK(label("Queued Lime")>=0 && sends==1);
  first(false);show();CHECK(paper[195]==GColorYellow && label("Adding Lime")>=0 && sends==2);
  page("Berry","1 kg","trip\t0\t2" LAST,"3/5 here");ack(C,"Lime","trip:00000002",false);show();
  CHECK(paper[195]==GColorGreen && buzzes==2);
  start(false);click("select");advance(180); first(false);show();
  advance(400);paint();CHECK(paper[195]==GColorGreen && buzzes==1);
}
static void check_retry_offer(void){
  bool was_linked=linked;
  for(int retry=0;retry<2;retry++) {
    open_trip=false;linked=false;start(false);click("select");advance(700);click("select");
    CHECK(sends==1 && waiting==2 && label("Checking cart...")<0);
    memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"checkingCart");
    if(retry){show();CHECK(label("Checking cart...")>=0 && label("Select to add")<0 && sends==1 && waiting==2);}
    else receive(&in,NULL); // Coalesced frames must still show that the extra pick was discarded.
    advance(700);down(NULL,"select");
    memset(&in,0,sizeof in);NUM(Seq,ui.seq);NUM(Token,300);STR(State,"retryOffer");STR(Title,"Pear");
    STR(Store,"Market");STR(Qty,"3");STR(Progress,"1/5 here");STR(Ref,"trip:00000001");
    STR(Hint,"EDIT");STR(Action,C);show();up(NULL,"select");paint();
    CHECK(label("Add not confirmed")>=0 && label("Pear")>=0 && label("Market")>=0 && label("3")>=0);
    CHECK(label("Queue cleared")>=0);
    CHECK(label("Select: retry")<0 && !waiting && !eligible() && !buzzes && sends==1);
    advance(700);down(NULL,"select");paint();up(NULL,"select");paint();
    CHECK(sends==1 && label("Select: retry")>=0 && label("Back: refresh")>=0);
    down(NULL,"select");advance(HOLD_MS);up(NULL,"select");paint();CHECK(sends==1);
    if(retry){
      click("select");CHECK(sends==2 && SENT(Op,"retryCheck") && SENT(Token,C) && SENT(Ref,"trip:00000001"));
      CHECK(timer && timer->due-clock_ms==29000);
      page("Lime","2","trip\t0\t2\nb00000002\tFruit\tLime\t2" R3,"3/5 here");
      ack(D,"Pear","trip:00000001",false);STR(Notice,"retry:2/5 here");
      show();CHECK(active("Lime") && sends==2 && buzzes==1 && eligible() && !waiting);
    }else{
      back(NULL,NULL);paint();CHECK(sends==2 && SENT(Op,"sync") && SENT(Token,"") && !waiting);
      page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,B);show();
      CHECK(active("Pear") && !buzzes && !eligible());
    }
    stop("setup");finish_recovery();
  }
  advance(800);linked=was_linked;
}
static void queued_recovery_notice(void){
  const char *tags[]={"storeChanged","membersChanged","reconciled","inCart","skipped"};
  const char *headings[]={"Now at Central","Shoppers changed","Cart rechecked","Pear in cart","Not sent"};
  bool was_linked=linked;
  for(int mode=0;mode<5;mode++) {
    open_trip=false;linked=false;start(false);click("select");advance(700);click("select");
    CHECK(sends==1 && waiting==2);
    if(mode!=4) {
      memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"checkingCart");
      receive(&in,NULL); // Both phone packets arrive before the next frame.
    }
    if(mode==0)page("Pear","3","nextstop\t0\t4" ALL,"1/5 here");
    else if(mode==1)page("Pear","3","newroster\t0\t4" ALL,"1/5 here");
    else if(mode==3)page("Lime","2","trip\t0\t3" NEXT,"2/5 here");
    else page("Pear","3","trip\t0\t4" ALL,"1/5 here");
    STR(Hint,"EDIT");STR(Action,B);STR(Notice,tags[mode]);
    if(mode==0) { STR(Route,"yes");STR(Store,"Central"); }
    if(mode==1) STR(Shared,"yes");
    show();
    CHECK(label(headings[mode])>=0 && label("Queue cleared")>=0);
    CHECK(!waiting && !eligible() && !buzzes && sends==1 && !ui.request && label("Checking cart...")<0);
    advance(700);paint();CHECK(label("Select to add")<0 && label("Queue cleared")>=0);
    click("select");CHECK(sends==1 && !waiting && !ui.request);
    advance(4000);paint();CHECK(label("Queue cleared")<0 && label("Select to add")>=0);
    click("select");CHECK(sends==2 && SENT(Op,"check") && SENT(Token,B) && waiting==1);
    stop("setup");finish_recovery();
  }
  advance(800);linked=was_linked;
}
static void launch_recovery(void){
  linked=false;ui.seq=98;open_trip=true;sync_now();send_request(NULL);
  CHECK(SENT(Op,"launch") && number(&out,MESSAGE_KEY_Seq)==99);
  page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"SHOP");STR(Action,A);NUM(Launch,123);show();
  CHECK(active("Pear") && !eligible());click("select");CHECK(SENT(Op,"check"));
  advance(29000);advance(1200);CHECK(SENT(Op,"sync") && SENT(Token,"recover") && number(&out,MESSAGE_KEY_Launch)==123);
  stop("setup");finish_recovery();

  ui.seq=0;open_trip=true;sync_now();send_request(NULL);
  CHECK(SENT(Op,"launch") && number(&out,MESSAGE_KEY_Seq)==1);
  page("Pear","3","newtrip\t0\t4" ALL,"1/5 here");STR(Hint,"SHOP");STR(Action,B);NUM(Launch,200);show();
  advance(700);click("select");CHECK(SENT(Op,"check") && number(&out,MESSAGE_KEY_Seq)==2);
  advance(30200);CHECK(SENT(Token,"recover") && number(&out,MESSAGE_KEY_Launch)==200 && !buzzes);
  page("Pear","3","newtrip\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Notice,"reconciled");STR(Action,C);
  show_packet();CHECK(requested("sync") && !eligible()); // Missing generation cannot settle recovery.
  NUM(Launch,123);show_packet();CHECK(requested("sync") && !eligible());
  STR(Launch,"200");show_packet();CHECK(requested("sync") && !eligible());
  NUM(Launch,200);in.v[MESSAGE_KEY_Launch].type=TUPLE_INT;in.v[MESSAGE_KEY_Launch].length=1;
  show_packet();CHECK(requested("sync") && !eligible()); // Signed byte is -56, not the current generation.
  NUM(Launch,200);show_packet();CHECK(!ui.request && active("Pear") && !buzzes && !eligible());

  sync_now();send_request(NULL);CHECK(SENT(Op,"sync") && !dict_find(&out,MESSAGE_KEY_Launch));
  page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,D);STR(Notice,"reconciled");
  NUM(Launch,123);show_packet();CHECK(requested("sync") && !eligible());
  page("Pear","3","newtrip\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,D);NUM(Launch,200);
  show_packet();CHECK(!ui.request && active("Pear") && !buzzes && !eligible());
}
static void fallback_refresh_packets(void){
  bool was_linked=linked;
  for(int mode=0;mode<2;mode++) {
    linked=false;open_trip=false;start(false);sync_now();
    memset(&in,0,sizeof in);NUM(Seq,ui.seq);NUM(Token,300);
    STR(State,mode?"clear":"empty");STR(Title,mode?"Store clear":"Cart empty");STR(Store,"Market");
    if(mode)STR(Progress,"1/1 here");
    STR(Hint,"EDIT");STR(Action,B);STR(Undo,"Pear");show();
    advance(700);paint();CHECK(eligible() && label("Select: refresh")>=0);
    click("select");CHECK(sends==1 && SENT(Op,"sync") && !dict_find(&out,MESSAGE_KEY_Token));
    CHECK(!dict_find(&out,MESSAGE_KEY_Launch) && !dict_find(&out,MESSAGE_KEY_Ref));
    page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,C);show();
    CHECK(!ui.request && active("Pear") && !buzzes);
    // Menu refresh still sends the locally highlighted display anchor.
    advance(700);move_key("down");back(NULL,NULL);paint();move_key("down");click("select");
    CHECK(sends==2 && SENT(Op,"sync") && SENT(Ref,"trip:00000002") && !dict_find(&out,MESSAGE_KEY_Token));
    stop("setup");finish_recovery();
  }
  advance(800);linked=was_linked;
}
static void stale_launch_during_checking_cart(void){
  bool was_linked=linked;
  linked=false;ui.seq=2147483646;open_trip=true;sync_now();send_request(NULL);
  CHECK(SENT(Op,"launch") && number(&out,MESSAGE_KEY_Seq)==2147483647);
  page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"SHOP");STR(Action,A);NUM(Launch,123);show_packet();
  click("select");CHECK(SENT(Op,"check") && number(&out,MESSAGE_KEY_Seq)==1);
  first(false);show_packet();CHECK(buzzes==1 && eligible());
  sync_now();send_request(NULL);CHECK(SENT(Op,"sync") && !dict_find(&out,MESSAGE_KEY_Token));
  uint32_t old_seq=number(&out,MESSAGE_KEY_Seq);CHECK(old_seq==2);

  for(int tagged=1;tagged>=0;tagged--) {
    stop("setup");finish_recovery();advance(800);sends=buzzes=0;
    ui.seq=0;open_trip=true;sync_now();send_request(NULL);
    CHECK(SENT(Op,"launch") && number(&out,MESSAGE_KEY_Seq)==1);
    page("Lime","2","newtrip\t0\t3" NEXT,"2/5 here");STR(Hint,"SHOP");STR(Action,C);NUM(Launch,456);show_packet();
    click("select");CHECK(SENT(Op,"check") && number(&out,MESSAGE_KEY_Seq)==old_seq);
    memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"checkingCart");show_packet();
    CHECK(checking_cart && waiting==1 && !buzzes && !eligible());
    AppTimer *original=timer;
    if(tagged) {
      // Delayed ordinary sync from the previous launch, issued with its own Undo.
      page("Lime","2","trip\t0\t3" NEXT,"2/5 here");NUM(Seq,old_seq);
      STR(Hint,"EDIT");STR(Action,D);STR(Undo,"Pear");NUM(Launch,123);show_packet();
      CHECK(requested("check") && checking_cart && waiting==1 && timer==original && sends==2);
      CHECK(label("Checking cart...")>=0 && !buzzes && !eligible());
      page("Berry","1 kg","newtrip\t0\t2" LAST,"3/5 here");STR(Hint,"EDIT");STR(Action,B);
      STR(Notice,"inCart");show_packet();
      CHECK(!ui.request && !checking_cart && !waiting && active("Berry") && label("Lime in cart")>=0);
    }else{
      // A receipt purporting to settle the current readback is still invalid.
      page("Berry","1 kg","newtrip\t0\t2" LAST,"3/5 here");ack(B,"Lime","newtrip:00000002",false);show_packet();
      CHECK(is("unknown") && !ui.request && !waiting);
    }
    CHECK(!buzzes && !eligible() && sends==2);
  }
  stop("setup");finish_recovery();advance(800);linked=was_linked;
}
static void uncertainty_icons(void){
  bool was_linked=linked;open_trip=false;linked=false;
  start(false);click("select");advance(700);paint();CHECK(!stroke_count(GColorYellow));
  memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"checkingCart");show();
  CHECK(label("Checking cart...")>=0 && !stroke_count(GColorYellow));
  memset(&in,0,sizeof in);NUM(Seq,ui.seq);NUM(Token,300);STR(State,"retryOffer");STR(Title,"Pear");
  STR(Store,"Market");STR(Qty,"3");STR(Progress,"1/5 here");STR(Ref,"trip:00000001");
  STR(Hint,"EDIT");STR(Action,C);show();
  int heading=label("Add not confirmed");
  CHECK(heading>=0 && stroke_count(GColorYellow)>=7 && stroke_count(GColorBlack)>=2);
  int right=0,last_width=0;
  for(int i=0;i<nstrokes;i++)if(strokes[i].color==GColorYellow){
    GRect r=strokes[i].rect;CHECK(r.w>last_width && r.y+1<labels[heading].rect.y+labels[heading].rect.h);
    last_width=r.w;right=r.x+r.w;
  }
  CHECK(right<labels[heading].rect.x && text_width(labels[heading].text,labels[heading].font)<=labels[heading].rect.w);
  advance(700);click("select");CHECK(SENT(Op,"retryCheck") && label("Verifying item...")>=0 && !stroke_count(GColorYellow));
  stop("unknown");paint();CHECK(label("Queue stopped")>=0 && stroke_count(GColorYellow)>=7);
  finish_recovery();paint();CHECK(label("Verify cart")>=0 && stroke_count(GColorYellow)>=7 && !buzzes);
  stop("setup");paint();CHECK(!stroke_count(GColorYellow));
  advance(800);linked=was_linked;
}
static void hidden_join(void){
  #define APPLE "\nc00000004\tFruit\tApple\t"
  for(int brk=0;brk<=1;brk++){
    char rows[200];
    advance(800);sync_now();sends=buzzes=0;
    snprintf(rows,sizeof rows,"trip\t1\t4" R1 "\n%c00000002\tFruit\tLime\t2" R3 APPLE,brk ? 'b' : 'c');
    page("Lime","2",rows,"0/4 here");STR(Hint,"EDIT");STR(Action,A);show();
    click("select");
    CHECK(active("Berry") && label("Pear")>=0 && label("Apple")>=0 && label("Lime")==-1);
    CHECK(label("Adding Lime")>=0 && label("1 pending")>=0 && sends==1 && SENT(Ref,"trip:00000002"));
    int first=pinned_heading("Fruit");
    CHECK(label_count("Fruit")==1+brk);
    if(brk) for(int i=0;i<nlabels;i++) if(i!=first && !strcmp(labels[i].text,"Fruit")){
      heading_before(i,label("Berry"));
      CHECK(labels[label("Pear")].rect.y+labels[label("Pear")].rect.h<=labels[i].rect.y);
    }
    snprintf(rows,sizeof rows,"trip\t1\t3" R1 "\n%c00000003\tFruit\tBerry\t1 kg" APPLE,brk ? 'b' : 'c');
    page("Berry","1 kg",rows,"1/4 here");ack(B,"Lime","trip:00000002",false);show();
    CHECK(active("Berry") && label("Got Lime")>=0 && label_count("Fruit")==1+brk && buzzes==1);
  }
}
static void moving_list(void){
  five(false);int lime_y=labels[label("Lime")].rect.y;
  click("down");advance(36);paint();
  CHECK(!sends && !ui.request && paper[44]==GColorBlack && paper[90]==GColorDarkGray && paper[100]==GColorDarkGray);
  CHECK(label("Pear")>=0 && label("Berry")>=0 && label("Bun")==-1);
  advance(130);paint();CHECK(active("Lime") && labels[label("Lime")].rect.y==lime_y);
  move_key("down");CHECK(active("Berry") && label("Pear")>=0);
  click("down");
  for(int f=0;f<=4;f++) {
    CHECK(label("Lime")>=0 && label("Milk")==-1);
    int bread=label("Bread"), bun=label("Bun");
    if(bread>=0) {
      int y=labels[bread].rect.y;
      for(int p=y;p<y+labels[bread].rect.h && p<188;p++) CHECK(paper[p]==GColorBlack);
      if(bun>=0) heading_before(bread,bun);
    }
    if(f<4) CHECK(!painted);
    else CHECK(active("Bun"));
    pinned_heading("Fruit");
    advance(24);paint();
  }
  move_key("up");CHECK(active("Berry") && label("Lime")>=0 && label("Bun")>=0 && !sends);
  move_key("down");move_key("down");CHECK(active("Milk") && label("Berry")>=0 && !sends);
  move_key("down");CHECK(active("Pear") && label("Berry")>=0 && !sends);
}
static void check_sticky_step(char *dir,const char *moving,const char *selected,const char *outgoing){
  CHECK(label(moving)>=0 && label(outgoing)>=0);
  int last_y=labels[label(moving)].rect.y, sign=!strcmp(dir,"down") ? -1 : 1;
  click(dir);
  CHECK(label(outgoing)>=0); // Keep the outgoing row until it leaves the viewport.
  for(int f=0;f<=4;f++) {
    int h=pinned_heading("Fruit"), y=labels[h].rect.y;
    CHECK(label_count("Fruit")==1 && label("Bread")==-1);
    for(int p=y;p<y+labels[h].rect.h;p++) CHECK(paper[p]==GColorBlack);
    int item=label(moving);
    CHECK(item>=0 && (labels[item].rect.y-last_y)*sign>0);
    last_y=labels[item].rect.y;
    if(f<4){advance(24);paint();}
  }
  CHECK(active(selected) && label(outgoing)==-1 && !sends);
}
static void sticky_movement(void){
  sync_now();sends=0;page("Pear","3","trip\t0\t8" R1 R2 R3
    "\nc00000004\tFruit\tApple\t\nc00000005\tFruit\tQuince\t"
    "\nb00000006\tBread\tBun\t\nc00000007\tBread\tToast\t\nc00000008\tBread\tLoaf\t","0/8 here");
  STR(Hint,"EDIT");STR(Action,A);show();
  move_key("down");move_key("down");CHECK(active("Berry"));
  check_sticky_step("down","Lime","Apple","Pear");
  check_sticky_step("down","Berry","Quince","Lime");
  move_key("up");move_key("up");CHECK(active("Berry"));
  check_sticky_step("up","Apple","Lime","Quince");
  check_sticky_step("up","Berry","Pear","Apple");

  for(int i=0;i<4;i++) move_key("down");
  move_key("down");CHECK(active("Bun"));pinned_heading("Fruit");
  move_key("down");CHECK(active("Toast"));pinned_heading("Fruit");
  move_key("down");CHECK(active("Loaf"));pinned_heading("Bread");
  move_key("up");move_key("up");CHECK(active("Bun"));pinned_heading("Bread");
  move_key("up");CHECK(active("Quince") && !sends);pinned_heading("Fruit");
}
static void contrast_trip(void){
  sync_now();sends=0;page(LONG,AMOUNT,"trip\t0\t5\nb00000001\tFruit\t" LONG "\t" AMOUNT
    "\nc00000002\tFruit\tFresh fruit packed for a long journey\t4 extra large bags"
    R3 "\nc00000004\tFruit\tClementines for the whole family\t750 g (family pack)"
    "\nc00000005\tFruit\tQuince\t2","0/5 here");
  STR(Hint,"EDIT");STR(Action,A);show();
  CHECK(active(LONG) && labels[label(AMOUNT)].color==GColorDarkGreen);
  CHECK(labels[label(LONG)].rect.h>=40 && labels[label(AMOUNT)].rect.h>=40);
}
static void check_motion_contrast(char *dir,const char *selected,const char *qty,bool scrolling){
  click(dir);
  int last_y=0, sign=!strcmp(dir,"down") ? 1 : -1;
  for(int f=0;f<4;f++) {
    pinned_heading("Fruit");
    int low_names=0, low_qty=0, wrapped_names=0, wrapped_qty=0;
    // Sample the whole visible text box, not only its top edge (labels[].bg).
    for(int i=0;i<nlabels;i++) {
      GRect r=labels[i].rect;
      bool amount=labels[i].align==GTextAlignmentRight;
      if(r.x!=14 && !(amount && r.x+r.w==195)) continue;
      int top=r.y<44 ? 44 : r.y, bottom=r.y+r.h>188 ? 188 : r.y+r.h;
      if(top>=bottom) continue;
      if(r.h>=40) { if(amount) wrapped_qty++; else wrapped_names++; }
      for(int y=top;y<bottom;y++) {
        bool readable=labels[i].color==GColorWhite ? paper[y]!=GColorWhite : paper[y]==GColorWhite;
        if(!readable) { if(amount) low_qty++; else low_names++; break; }
      }
    }
    CHECK(wrapped_names>0 && wrapped_qty>0);
    if(low_names || low_qty) fprintf(stderr,"Frame %d: low contrast in %d product names and %d quantities\n",f+1,low_names,low_qty);
    CHECK(!low_names && !low_qty);
    int bar=44;
    while(bar<188 && paper[bar]!=GColorDarkGray) bar++;
    CHECK(bar+1<188 && paper[bar+1]==GColorDarkGray);
    int item=label(selected);
    CHECK(item>=0);
    int y=scrolling ? labels[item].rect.y : bar;
    CHECK(!f || (y-last_y)*sign*(scrolling ? -1 : 1)>0);
    last_y=y;
    CHECK(painted==(f>=2));
    advance(24);paint();
  }
  CHECK(active(selected) && label(qty)>=0 && !sends);
  CHECK(labels[label(qty)].bg==GColorWhite && labels[label(qty)].color==GColorDarkGreen);
}
static void glide_contrast(void){
  contrast_trip();
  check_motion_contrast("down","Fresh fruit packed for a long journey","4 extra large bags",false);
  check_motion_contrast("up",LONG,AMOUNT,false);
}
static void scroll_contrast(void){
  contrast_trip();move_key("down");move_key("down");
  check_motion_contrast("down","Clementines for the whole family","750 g (family pack)",true);
  move_key("up");move_key("up");
  check_motion_contrast("up",LONG,AMOUNT,true);
}
static void cross_heading_glide(void){
  five(false);move_key("down");move_key("down");move_key("down");
  pinned_heading("Fruit");CHECK(active("Bun"));
  int bread=label("Bread"), berry=label("Berry"), bun=label("Bun");
  CHECK(bread>=0 && berry>=0 && bun>=0);
  int heading_y=labels[bread].rect.y, berry_y=labels[berry].rect.y, bun_y=labels[bun].rect.y;
  int up_pixels=0, down_pixels=0;
  click("up");
  for(int f=0;f<4;f++) {
    pinned_heading("Fruit");
    bread=label("Bread");berry=label("Berry");bun=label("Bun");
    CHECK(bread>=0 && berry>=0 && bun>=0);
    CHECK(labels[berry].color==GColorWhite && labels[bun].color==GColorWhite);
    CHECK(labels[bread].rect.y==heading_y && labels[berry].rect.y==berry_y && labels[bun].rect.y==bun_y);
    CHECK(label_count("Bread")==1 && label_count("Fruit")==1 && !sends);
    int up=0, down=0;
    for(int y=44;y<188;y++) {
      if(y>=heading_y && y<heading_y+labels[bread].rect.h) CHECK(paper[y]==GColorBlack);
      else if(paper[y]==GColorDarkGray) { if(y<heading_y) up++; else down++; }
    }
    CHECK(up>up_pixels && (!f || down<down_pixels) && down>0);
    up_pixels=up;down_pixels=down;
    advance(24);paint();
  }
  CHECK(active("Berry"));
}
static void cross_scroll_page(void){
  sync_now();sends=0;page("Pear","3","trip\t0\t5" R1
    "\nb00000002\tBread\tBun\t2\nc00000003\tBread\tToast\t2 slices"
    "\nb00000004\tDairy\tMilk\t1 L\nb00000005\tBath\tSoap\t2 bars","0/5 here");
  STR(Hint,"EDIT");STR(Action,A);show();
  move_key("down");move_key("down");CHECK(active("Toast"));
}
static void check_cross_scroll(char *dir,const char *selected,const char *shared,const char *leaving){
  int last=labels[label(shared)].rect.y, sign=!strcmp(dir,"down") ? -1 : 1;
  click(dir);
  for(int f=0;f<4;f++) {
    CHECK(label_count(shared)==1 && label_count(selected)<=1);
    CHECK(labels[label(shared)].color==GColorWhite);
    if(label(selected)>=0) CHECK(labels[label(selected)].color==GColorWhite);
    else CHECK(f==0); // A later heading may enter before its product.
    if(!f) CHECK(label_count(leaving)==1);
    int y=labels[label(shared)].rect.y;
    CHECK((y-last)*sign>0);
    last=y;
    for(int i=0;i<nlabels;i++) if(labels[i].color==GColorCyan) {
      GRect r=labels[i].rect;
      for(int p=r.y<22?22:r.y;p<r.y+r.h && p<188;p++) CHECK(paper[p]==GColorBlack);
    }
    CHECK(!painted && !sends);
    advance(24);paint();
  }
  CHECK(active(selected) && label(leaving)==-1 && !sends);
  CHECK((labels[label(shared)].rect.y-last)*sign>0);
}
static void cross_aisle_scroll(void){
  cross_scroll_page();
  check_cross_scroll("down","Milk","Toast","Pear");pinned_heading("Bread");
  check_cross_scroll("down","Soap","Milk","Bun");pinned_heading("Bread");
  move_key("up");move_key("up");CHECK(active("Toast"));
  check_cross_scroll("up","Bun","Toast","Soap");pinned_heading("Bread");
  check_cross_scroll("up","Pear","Toast","Milk");pinned_heading("Fruit");
}
static void same_aisle_mixed_edges(void){
  #define JUICE "\nb00000001\tJuice\tPineapple juice\t"
  #define GOUDA "\n%c00000002\tCheese\tGouda\t"
  #define PARMESAN "\nc00000003\tCheese\tParmesan\t"
  #define BRIE "\nc00000004\tCheese\tBrie\t"
  char rows[250];
  snprintf(rows,sizeof rows,"trip\t0\t4" JUICE GOUDA PARMESAN BRIE,'b');
  sync_now();sends=0;page("Pineapple juice","",rows,"0/4 here");STR(Group,"Juice");STR(Hint,"EDIT");STR(Action,A);show();
  move_key("down");move_key("down");pinned_heading("Juice");CHECK(active("Parmesan"));
  check_cross_scroll("down","Brie","Parmesan","Pineapple juice");pinned_heading("Cheese");
  move_key("up");move_key("up");CHECK(active("Gouda"));
  check_cross_scroll("up","Pineapple juice","Parmesan","Brie");pinned_heading("Juice");

  // Mirror the same-aisle edge: the unrelated heading is at the bottom.
  sync_now();page("Bread","","trip\t4\t5\nb00000001\tCheese\tEdam\t"
    "\nc00000002\tCheese\tGouda\t" PARMESAN BRIE "\nb00000005\tBakery\tBread\t","0/5 here");
  STR(Group,"Bakery");STR(Hint,"EDIT");STR(Action,A);show();move_key("up");move_key("up");
  CHECK(active("Parmesan") && label("Bread")>=0);
  check_cross_scroll("up","Gouda","Parmesan","Bread");pinned_heading("Cheese");
}
static void cheese_page(int start,int pos,bool cart_view,int fault,uint32_t seq){
  char rows[600], title[20], qty[8], progress_text[20];
  const char *scope=fault==3 ? "other" : "trip";
  int end=snprintf(rows,sizeof rows,"%s%s\t%d\t12",scope,cart_view?"-c":"",pos);
  for(int i=0;i<8;i++) {
    int number=(start-1+i)%12+1;
    int amount=number+(fault==1 && i==0 ? 1 : 0);
    char tag=(!i || number==1 || (fault==2 && i==1)) ? 'b' : 'c';
    end+=snprintf(rows+end,sizeof rows-end,"\n%c%08x\tCheese\tCheese %d\t%d%s",
                  tag,(unsigned)number,number,amount,cart_view?"\tMarket":"");
  }
  int chosen=(start-1+pos)%12+1;
  snprintf(title,sizeof title,"Cheese %d",chosen);snprintf(qty,sizeof qty,"%d",chosen);
  snprintf(progress_text,sizeof progress_text,cart_view?"Cart %d/12":"0/12 here",fault==5 ? 2 : chosen);
  page(title,qty,rows,progress_text);STR(Group,"Cheese");STR(Hint,"EDIT");STR(Action,start==7 ? B : A);NUM(Seq,seq);
  if(cart_view) STR(State,"cart");
  show();
}
static void cache_motion(void){
  for(int cart_view=0;cart_view<2;cart_view++) {
    sync_now();sends=0;cheese_page(1,0,cart_view,0,ui.seq);
    for(int i=1;i<8;i++) move_key("down");
    CHECK(active("Cheese 8") && label("Cheese 6")>=0 && !sends);
    int eight=labels[label("Cheese 8")].rect.y;
    click("down");CHECK(sends==1 && SENT(Op,"next"));
    CHECK(SENT(Ref,cart_view?"trip-c:00000008":"trip:00000008"));
    cheese_page(7,2,cart_view,0,ui.seq+1);CHECK(paging() && active("Cheese 8") && sends==1);
    cheese_page(7,2,cart_view,0,ui.seq);
    CHECK(label("Cheese 8")>=0 && label("Cheese 9")>=0 && !painted);
    int y=labels[label("Cheese 8")].rect.y;CHECK(y<eight);
    advance(24);paint();CHECK(labels[label("Cheese 8")].rect.y<y);
    click("select");CHECK(sends==1 && !waiting); // A press on an incoming row cannot carry over.
    advance(96);paint();CHECK(active("Cheese 9") && label("Cheese 7")>=0 && label("Cheese 10")==-1 && sends==1);
    move_key("up");move_key("up");CHECK(active("Cheese 7"));
    y=labels[label("Cheese 7")].rect.y;
    click("up");CHECK(sends==2 && SENT(Op,"prev"));
    cheese_page(4,2,cart_view,0,ui.seq);
    CHECK(label("Cheese 7")>=0 && labels[label("Cheese 7")].rect.y>y && !painted);
    advance(120);paint();CHECK(active("Cheese 6") && label("Cheese 8")>=0 && label("Cheese 9")==-1 && sends==2);
    move_key("up");move_key("up");CHECK(active("Cheese 4"));
    click("up");CHECK(sends==3 && SENT(Op,"prev"));
    cheese_page(1,2,cart_view,0,ui.seq);CHECK(!painted && label("Cheese 4")>=0);
    advance(120);paint();CHECK(active("Cheese 3") && label("Cheese 5")>=0 && sends==3);
  }
  for(int fault=1;fault<=5;fault++) {
    sync_now();sends=0;cheese_page(1,7,fault==5,0,ui.seq);
    click("down");CHECK(sends==1 && SENT(Op,"next"));
    cheese_page(7,2,fault>=4,fault,ui.seq);
    CHECK(active("Cheese 9") && label("Cheese 8")==-1 && !slide.timer && sends==1);
  }
  sync_now();sends=0;cheese_page(5,7,false,0,ui.seq);
  click("down");CHECK(sends==1 && SENT(Op,"next"));
  cheese_page(1,0,false,0,ui.seq);
  CHECK(active("Cheese 1") && label("Cheese 12")==-1 && !slide.timer && sends==1);
}
static void quick_key(char *key){down(NULL,key);up(NULL,key);paint();}
static void page_reversal(void){
  for(int cart_view=0;cart_view<2;cart_view++) {
    sync_now();sends=0;cheese_page(1,7,cart_view,0,ui.seq);
    CHECK(active("Cheese 8") && label("Cheese 6")>=0);
    quick_key("down");CHECK(sends==1 && SENT(Op,"next"));
    cheese_page(7,2,cart_view,0,ui.seq);advance(24);paint();
    int seven=label("Cheese 7"), eight=label("Cheese 8");
    CHECK(seven>=0 && eight>=0 && !painted);
    int y7=labels[seven].rect.y, y8=labels[eight].rect.y, before[144];
    memcpy(before,paper+44,sizeof before);

    // The logical reversal takes effect now; the four-row animation doesn't jump.
    quick_key("up");
    CHECK(!strcmp(aisle.rows[focus()].title,"Cheese 8") && sends==1);
    CHECK(label("Cheese 7")>=0 && label("Cheese 8")>=0);
    CHECK(labels[label("Cheese 7")].rect.y==y7 && labels[label("Cheese 8")].rect.y==y8);
    CHECK(!memcmp(before,paper+44,sizeof before) && !painted);
    quick_key("down");quick_key("up"); // Further quick keys retarget without restarting.
    CHECK(!memcmp(before,paper+44,sizeof before) && sends==1);
    quick_key("select");CHECK(sends==1 && !waiting);
    advance(24);paint();
    CHECK(label("Cheese 7")>=0 && label("Cheese 8")>=0);
    CHECK(labels[label("Cheese 7")].rect.y<y7 && labels[label("Cheese 8")].rect.y<y8);

    advance(48);paint();
    eight=label("Cheese 8");int nine=label("Cheese 9");
    CHECK(eight>=0 && nine>=0 && !painted);
    y8=labels[eight].rect.y;
    int bar=y8;
    while(bar<188 && paper[bar]!=GColorDarkGray) bar++;
    CHECK(bar>y8 && bar<=labels[nine].rect.y);
    quick_key("select");CHECK(sends==1 && !waiting);
    advance(24);paint();
    CHECK(label("Cheese 8")>=0 && labels[label("Cheese 8")].rect.y==y8);
    CHECK(paper[bar-1]==GColorDarkGray);
    advance(120);paint();
    CHECK(active("Cheese 8") && label("Cheese 7")>=0 && label("Cheese 9")>=0);
    CHECK(label("Cheese 6")==-1 && aisle.top==0 && !slide.timer && sends==1);
    click("select");
    CHECK(sends==2 && SENT(Op,cart_view?"return":"check") && SENT(Token,B));
    CHECK(SENT(Ref,cart_view?"trip-c:00000008":"trip:00000008"));
    // End the synthetic session before running the other list type.
    stop("setup");finish_recovery();advance(800);
  }

  // When the whole old viewport still exists, reverse the row motion itself.
  sync_now();sends=0;cheese_page(7,0,false,0,ui.seq);
  quick_key("up");CHECK(sends==1 && SENT(Op,"prev"));
  cheese_page(4,2,false,0,ui.seq);advance(24);paint();
  int y=labels[label("Cheese 7")].rect.y;
  quick_key("down");CHECK(labels[label("Cheese 7")].rect.y==y);
  advance(24);paint();CHECK(labels[label("Cheese 7")].rect.y<y);
  advance(24);paint();CHECK(active("Cheese 7") && label("Cheese 9")>=0 && !slide.timer && sends==1);
}
static void quick_motion(void){
  cross_scroll_page();
  int original=labels[label("Toast")].rect.y;
  quick_key("down");advance(24);paint();
  int midway=labels[label("Toast")].rect.y;
  CHECK(midway<original && labels[label("Toast")].color==GColorWhite);
  quick_key("up");CHECK(labels[label("Toast")].rect.y==midway && !painted);
  quick_key("down");CHECK(labels[label("Toast")].rect.y==midway && !painted);
  quick_key("up");advance(24);paint();
  CHECK(labels[label("Toast")].rect.y>midway && labels[label("Toast")].rect.y<original);
  advance(24);paint();CHECK(active("Toast") && labels[label("Toast")].rect.y==original && !slide.timer);

  quick_key("down");advance(48);paint();quick_key("down");
  CHECK(slide.timer && focus()==4 && !sends);
  advance(120);paint();CHECK(active("Soap") && !slide.timer);
  quick_key("down");CHECK(active("Pear") && !slide.timer && !sends); // Non-overlapping local wrap.

  // Two products still glide inside or across an aisle, with stationary rows.
  for(int cross=0;cross<2;cross++) {
    sync_now();page("Pear","3",cross ? "trip\t0\t2" R1 R4 : "trip\t0\t2" R1 R2,"0/2 here");show();
    const char *to=cross ? "Bun" : "Lime";
    int pear=labels[label("Pear")].rect.y, next=labels[label(to)].rect.y;
    quick_key("down");CHECK(slide.timer && labels[label(to)].color==GColorWhite);
    CHECK(labels[label("Pear")].rect.y==pear && labels[label(to)].rect.y==next);
    advance(120);paint();CHECK(active(to) && label("Pear")>=0 && !sends);
  }
}
static void pending_motion_reply(void){
  five(false);click("select");advance(630);paint();
  move_key("down");CHECK(active("Berry"));
  quick_key("down");CHECK(slide.timer && focus()==3 && waiting==1);
  down(NULL,"select");
  page("Lime","2","trip\t0\t4" NEXT R5,"1/5 here");ack(B,"Pear","trip:00000001",false);show();
  up(NULL,"select");advance(120);paint();
  CHECK(active("Bun") && !slide.timer && !waiting && sends==1 && buzzes==1);
}
static void unseen_during_scroll(void){
  five(false);move_key("down");move_key("down");CHECK(active("Berry"));
  down(NULL,"down");advance(70);up(NULL,"down"); // New focus, no draw yet.
  down(NULL,"select");paint();advance(70);up(NULL,"select");paint();
  CHECK(!sends && !painted);
  advance(26);paint();CHECK(active("Bun"));
  click("select");CHECK(sends==1 && SENT(Ref,"trip:00000004"));
  page("Milk","1 L","trip\t3\t4" R1 R2 R3 R5,"1/5 here");STR(Group,"Dairy");
  ack(B,"Bun","trip:00000004",false);show();
  CHECK(active("Milk") && label("Got Bun")>=0 && !waiting && buzzes==1);
  advance(800);
}
static void full_and_held(void){
  five(false);click("select");advance(630);click("select");advance(630);click("select");advance(630);
  move_key("down");CHECK(active("Milk") && sends==1 && label("3 pending - wait")>=0);
  click("select");CHECK(sends==1 && active("Milk"));move_key("up");CHECK(active("Bun"));
  stop("lost");paint();advance(800);click("select");
  start(false);click("select");advance(650);move_key("down");down(NULL,"select");
  first(false);show();up(NULL,"select");paint();
  CHECK(sends==2 && SENT(Ref,"trip:00000003") && SENT(Token,B) && active("Bun"));
  stop("lost");paint();advance(800);click("select");
}
static void large_trip(void){
  #define MORE "\nb00000006\tTea\tMint\t\nb00000007\tTea\tRose\t\nb00000008\tTea\tBlack\t"
  #define EXTRA "\nb00000009\tTea\tGreen\t"
  sync_now();page("Pear","3","trip\t0\t12" ALL R5 MORE,"0/12 here");STR(Hint,"EDIT");STR(Action,A);show();sends=0;
  for(int i=1;i<8;i++) move_key("down");
  CHECK(sends==0 && active("Black"));move_key("down");
  CHECK(sends==1 && SENT(Op,"next") && SENT(Ref,"trip:00000008") && active("Black"));
  click("select");CHECK(sends==1 && label("Loading more...")>=0 && label("Select to add")==-1);
  page("Green","","trip\t2\t12\nb00000007\tTea\tRose\t\nb00000008\tTea\tBlack\t" EXTRA ALL R5,"0/12 here");
  STR(Group,"Tea");STR(Hint,"EDIT");STR(Action,B);show();
  CHECK(label("Rose")>=0 && label("Black")>=0 && !painted && label("Select to add")==-1);
  advance(120);paint();CHECK(active("Green") && label("Select to add")>=0);
  move_key("up");move_key("up");CHECK(active("Rose"));click("select");
  CHECK(sends==2 && SENT(Op,"check") && SENT(Ref,"trip:00000007"));
  move_key("up");CHECK(sends==2 && active("Black") && label("More after saves")>=0);
  move_key("down");CHECK(active("Green") && label("More after saves")==-1 && sends==2);
  stop("lost");paint();advance(800);click("select");
}
static void consent_prompt(void){
  memset(&in,0,sizeof in);STR(State,"confirmCart");STR(Token,A);STR(Hint,"A1B2C3D4");show();
  CHECK(label("Cart access")>=0 && label("Compare code")>=0 && active("A1B2C3D4"));
  CHECK(label("Switch planned stores")>=0);
  CHECK(label("Add, return and undo")>=0 && label("Select: approve")>=0 && label("Back: cancel")>=0);
  click("select");CHECK(SENT(Op,"approveCart") && SENT(Token,A));
  memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"approvedCart");show();
  CHECK(label("Approved")>=0 && label("Continue on phone")>=0 && label("Select: approve")==-1);
  advance(700);click("select");CHECK(!ui.request);back(NULL,NULL);CHECK(SENT(Op,"cancel") && SENT(Token,A));
  stop("setup");advance(700);
  memset(&in,0,sizeof in);STR(State,"confirm");STR(Token,B);STR(Hint,"B2C3D4E5");show();
  CHECK(label("View only")>=0 && label("Compare code")>=0 && active("B2C3D4E5"));
  CHECK(label("Select: approve")>=0 && label("Back: cancel")>=0);
  click("select");CHECK(SENT(Op,"approve") && SENT(Token,B));stop("setup");advance(700);
  // Outside a recovery, a malformed replacement must still disarm the old code.
  memset(&in,0,sizeof in);STR(State,"confirmCart");STR(Token,A);STR(Hint,"A1B2C3D4");show();
  STR(Token,"invalid");show();CHECK(is("invalid") && !ui.token[0] && !expiry);
}
#define CART1 "\nb00000001\tFruit\tPear\t3\tMarket"
#define CART2 "\nb00000002\tBread\tBun\t2\tMarket"
#define CART3 "\nB00000003\tDairy\tMilk\t1 L\tEast"
static void cart_page(const char *token){
  advance(700);sync_now();page("Pear","3","trip-c\t0\t3" CART1 CART2 CART3,"Cart 1/3");STR(State,"cart");
  if(token){STR(Hint,"EDIT");STR(Action,token);STR(Undo,"Pear");}
  show();sends=buzzes=0;
}
static void cart_movement(void){
  cart_page(NULL);CHECK(active("Pear") && label("Bun")>=0 && label("Milk")>=0 && label("1/3")>=0);
  CHECK(label("CART")>=0 && labels[label("CART")].bg==GColorCyan && label("Market")>=0);
  click("down");CHECK(labels[label("Bun")].color==GColorWhite && label("2/3")>=0 && !sends);
  pinned_heading("Fruit");heading_before(label("Bread"),label("Bun"));
  advance(150);paint();CHECK(active("Bun") && label("2/3")>=0 && !sends);
  move_key("down");CHECK(active("Milk") && label("East")>=0 && label("3/3")>=0 && !sends);
  click("select");CHECK(SENT(Op,"sync") && SENT(Ref,""));
}
static void cart_detour_anchor(void){
  open_trip=false;five(false);move_key("down");move_key("down");
  back(NULL,NULL);paint();click("select");
  CHECK(SENT(Op,"review") && SENT(Ref,"trip:00000003"));
  page("Pear","3","trip-c\t0\t3" CART1 CART2 CART3,"Cart 1/3");STR(State,"cart");
  STR(Hint,"EDIT");STR(Action,B);show();
  move_key("down");back(NULL,NULL);paint();click("select");
  CHECK(SENT(Op,"list") && SENT(Ref,"trip-c:00000002"));
  page("Berry","1 kg","trip\t2\t5" ALL R5,"0/5 here");STR(Hint,"EDIT");STR(Action,C);show();
  CHECK(active("Berry") && sends==2 && !buzzes && label("Selection changed")<0);advance(700);
  back(NULL,NULL);paint();click("select");
  page("Pear","3","trip-c\t0\t2" CART1 CART3,"Cart 1/2");STR(State,"cart");
  STR(Hint,"EDIT");STR(Action,D);show();
  CHECK(active("Pear") && label("Selection changed")>=0 && sends==3 && !buzzes);advance(700);
}
static void shared_heading_motion(void){
  open_trip=false;advance(700);sync_now();
  #define PRODUCE_LONG "Fruit and vegetable produce"
  page("A","","trip\t0\t5\nb00000001\t" PRODUCE_LONG "\tA\t\nc00000002\t" PRODUCE_LONG "\tB\t"
    "\nc00000003\t" PRODUCE_LONG "\tC\t\nc00000004\t" PRODUCE_LONG "\tD\t\nc00000005\t" PRODUCE_LONG "\tE\t","0/5 here");
  STR(Hint,"EDIT");STR(Action,A);STR(Shared,"yes");STR(Group,PRODUCE_LONG);show();
  move_key("down");move_key("down");click("down");advance(24);paint();
  int heading=pinned_heading(PRODUCE_LONG), shared=label("Shared");
  CHECK(shared>=0 && labels[heading].rect.x+labels[heading].rect.w<=labels[shared].rect.x);
  advance(120);paint();
}
static void cached_detail_type(void){
  linked=false;open_trip=false;advance(800);sync_now();
  page("Crème fraîche entière","6 packs","trip\t0\t1\nb00000001\tDairy\tCrème fraîche entière\t6 packs","0/1 here");
  STR(Group,"Dairy");STR(Hint,"EDIT");STR(Action,A);show();sends=buzzes=0;
  down(NULL,"select");advance(HOLD_MS);up(NULL,"select");paint();
  int first_line=label("Crème fraîche"),last_line=label("entière"),qty=label("6 packs");
  CHECK(label("ARTICLE")<0 && first_line>=0 && last_line>=0 && qty>=0);
  CHECK(!strcmp(labels[first_line].font,FONT_KEY_GOTHIC_24_BOLD) && !strcmp(labels[last_line].font,FONT_KEY_GOTHIC_24_BOLD));
  CHECK(!strcmp(labels[qty].font,FONT_KEY_GOTHIC_24) && labels[qty].color==GColorCyan);
  CHECK(labels[first_line].rect.y<labels[last_line].rect.y && labels[last_line].rect.y<labels[qty].rect.y);
  CHECK(label("Market")>=0 && label("Dairy")>=0 && label("Cached details only")>=0 && !sends && !buzzes);
  back(NULL,NULL);paint();CHECK(active("Crème fraîche entière") && !sends);
}
static void cached_article(void){
  linked=false;open_trip=false;start(false);click("select");first(false);show();advance(700);paint();
  down(NULL,"select");advance(HOLD_MS);paint();
  CHECK(label("Back: list")>=0 && label("Lime")>=0 && label("2")>=0 && label("Market")>=0 && label("Fruit")>=0);
  CHECK(sends==1 && eligible() && buzzes==1);
  up(NULL,"select");paint();CHECK(label("Back: list")>=0 && sends==1);
  back(NULL,NULL);paint();CHECK(active("Lime") && sends==1);
  cart_page(A);move_key("up");CHECK(active("Milk") && label("Cannot return")>=0);
  down(NULL,"select");advance(HOLD_MS);up(NULL,"select");paint();
  CHECK(label("Back: list")>=0 && label("Milk")>=0 && label("East")>=0 && !sends);
  back(NULL,NULL);paint();CHECK(active("Milk") && !sends);
  cart_page(NULL);down(NULL,"select");advance(HOLD_MS);up(NULL,"select");paint();
  CHECK(label("Back: list")>=0 && !sends);back(NULL,NULL);paint();CHECK(active("Pear"));
}
static void article_reply(uint32_t seq,uint32_t index,const char *ref,const char *text){
  memset(&in,0,sizeof in);NUM(Seq,seq);NUM(DetailPage,index);STR(Ref,ref);STR(State,"article");STR(Article,text);show();
}
static void paged_article(void){
  open_trip=false;start(false);linked=true;
  down(NULL,"select");advance(HOLD_MS);paint();
  CHECK(label("Back: list")>=0 && label("Pear")>=0 && label("3")>=0);
  CHECK(sends==1 && SENT(Op,"article") && !*field(&out,MESSAGE_KEY_Token) && SENT(Ref,"trip:00000001"));
  uint32_t first_seq=number(&out,MESSAGE_KEY_Seq);
  article_reply(first_seq,1,"trip:00000001","=Wrong page");CHECK(label("Wrong page")<0);
  article_reply(first_seq,0,"trip:00000002","=Wrong row");CHECK(label("Wrong row")<0);
  article_reply(first_seq,0,"trip:00000001","+Crème fraîche entière\nSix large packs\nMarket\nFruit\nOne\nTwo\nThree\nFour\nFive\nSix");
  CHECK(label("Crème fraîche")>=0 && label("entière")>=0 && label("Six large packs")>=0 && label("Up/Down: more")>=0);
  up(NULL,"select");paint();CHECK(label("Back: list")>=0 && sends==1);
  click("down");CHECK(label("Six")>=0 && sends==1);
  click("down");CHECK(sends==2 && number(&out,MESSAGE_KEY_DetailPage)==1);
  uint32_t second=number(&out,MESSAGE_KEY_Seq);
  article_reply(first_seq,0,"trip:00000001","=Stale page");CHECK(label("Stale page")<0);
  article_reply(second,1,"trip:00000001","=Dernier mot");CHECK(label("Dernier mot")>=0);
  click("select");CHECK(sends==2 && label("Back: list")>=0);
  back(NULL,NULL);paint();CHECK(active("Pear") && sends==2);
  article_reply(second,1,"trip:00000001","=Retired page");CHECK(active("Pear") && label("Retired page")<0);
  click("select");CHECK(sends==3 && SENT(Op,"check") && SENT(Token,A) && !buzzes);
  first(false);show();linked=false;advance(700);
}
static void detail_fragment_type(void){
  static const char *part0="+Crème fraîche au";
  static const char *part1="+ lait entier\n2 grandes";
  static const char *part2="= boîtes\nStore: Market\nCategory: Dairy\n\nDescription longue\n\nStore: in notes";
  open_trip=false;start(false);linked=true;
  down(NULL,"select");advance(HOLD_MS);up(NULL,"select");paint();
  CHECK(sends==1 && SENT(Op,"article"));
  for(int n=0;n<5;n++) {
    int fragment=n<=2?n:4-n;
    CHECK((int)number(&out,MESSAGE_KEY_DetailPage)==fragment && SENT(Ref,"trip:00000001"));
    article_reply(number(&out,MESSAGE_KEY_Seq),fragment,"trip:00000001",fragment==0?part0:fragment==1?part1:part2);
    int title=label(fragment==0?"Crème fraîche au":"lait entier"),qty=label(fragment==1?"2 grandes":"boîtes");
    if(fragment!=2)CHECK(title>=0 && !strcmp(labels[title].font,FONT_KEY_GOTHIC_24_BOLD));
    if(fragment)CHECK(qty>=0 && !strcmp(labels[qty].font,FONT_KEY_GOTHIC_24) && labels[qty].color==GColorCyan);
    if(fragment==2) {
      int body=label("Description longue"),note=label("Store: in notes");
      CHECK(body>=0 && note>=0 && label("Category: Dairy")>=0 && label("Store: Market")>=0);
      CHECK(!strcmp(labels[body].font,FONT_KEY_GOTHIC_18) && !strcmp(labels[note].font,FONT_KEY_GOTHIC_18));
      CHECK(labels[note].color==GColorWhite && labels[note].rect.y>labels[body].rect.y);
    }
    CHECK(label("ARTICLE")<0 && label("Back: list")>=0 && sends==n+1 && !buzzes);
    if(n<4)click(n<2?"down":"up");
  }
  back(NULL,NULL);paint();CHECK(active("Pear") && sends==5 && !buzzes);
  linked=false;stop("setup");advance(800);
}
static void offline_article(void){
  open_trip=false;start(false);linked=true;
  down(NULL,"select");advance(HOLD_MS);up(NULL,"select");paint();
  CHECK(sends==1 && SENT(Op,"article") && label("Loading details...")>=0);
  uint32_t seq=number(&out,MESSAGE_KEY_Seq);
  connection(false);paint();
  CHECK(label("Back: list")>=0 && label("Pear")>=0 && label("Phone offline; cached")>=0);
  article_reply(seq,0,"trip:00000001","=Stale after disconnect");CHECK(label("Stale after disconnect")<0);
  click("select");CHECK(sends==1 && label("Back: list")>=0 && !eligible());
  back(NULL,NULL);paint();CHECK(label("Phone offline")>=0 && sends==1);
  stop("setup");
}
static void read_only_article_during_refresh(void){
  open_trip=false;cart_page(NULL);linked=true;
  click("select");CHECK(sends==1 && SENT(Op,"sync") && !ui.edit);
  advance(700);down(NULL,"select");advance(HOLD_MS);paint();
  CHECK(label("Back: list")>=0 && label("Pear")>=0 && label("Cached details only")>=0 && sends==1);
  page("Pear","3","trip-c\t0\t3" CART1 CART2 CART3,"Cart 1/3");STR(State,"cart");show();
  up(NULL,"select");paint();CHECK(active("Pear") && !ui.edit && sends==1 && !buzzes);
  stop("setup");linked=false;
}
static void cart_action_stripe(void){
  bool was_linked=linked;linked=false;open_trip=false;
  cart_page(A);int hint=label("Select to return");
  CHECK(hint>=0 && labels[hint].bg==GColorCyan && labels[hint].color==GColorBlack);
  CHECK(paper[197]==GColorDarkGray && paper[216]==GColorCyan);
  // Pending/verified feedback must retain its own colour, not advertise a new action.
  click("select");CHECK(sends==1 && SENT(Op,"return") && paper[216]!=GColorCyan && !buzzes);
  page("Bun","2","trip-c\t0\t2" CART2 CART3,"Cart 1/2");STR(State,"cart");STR(Group,"Bread");
  STR(Hint,"EDIT");STR(Action,B);STR(Ref,"trip-c:00000001");NUM(Buzz,1);show();
  CHECK(label("Returned Pear")>=0 && paper[197]==GColorGreen && paper[216]==GColorGreen && buzzes==1);
  advance(3000);move_key("down");CHECK(active("Milk") && label("Cannot return")>=0 && paper[216]==GColorDarkGray);
  cart_page(NULL);CHECK(label("Select: refresh")>=0 && paper[216]==GColorDarkGray);
  sync_now();page("Pear","3","trip-c\t0\t3" CART1 CART2 CART3,"Cart 1/3");
  STR(State,"cart");STR(Hint,"EDIT");STR(Action,C);STR(Shared,"yes");show();
  hint=label("Select: review return");
  CHECK(hint>=0 && labels[hint].color==GColorBlack && paper[197]==GColorDarkGray && paper[216]==GColorCyan);
  click("select");CHECK(sends==1 && SENT(Op,"returnPick") && SENT(Ref,"trip-c:00000001"));
  stop("setup");finish_recovery();
  start(false);CHECK(label("Select to add")>=0 && paper[216]==GColorDarkGray);
  stop("setup");finish_recovery();advance(800);linked=was_linked;
}
static void cart_returns(void){
  cart_page(A);CHECK(label("Select to return")>=0);move_key("up");
  CHECK(active("Milk") && label("Cannot return")>=0);click("select");CHECK(sends==0);
  move_key("up");click("select");
  CHECK(sends==1 && SENT(Op,"return") && SENT(Token,A) && SENT(Ref,"trip-c:00000002"));
  CHECK(label("Returning Bun")>=0 && label("1 pending")>=0 && !buzzes);
  move_key("up");CHECK(active("Pear"));
  page("Milk","1 L","trip-c\t1\t2" CART1 CART3,"Cart 2/2");STR(State,"cart");STR(Group,"Dairy");STR(Store,"East");
  ack(B,"Pear","trip-c:00000002",false);show();
  CHECK(active("Pear") && label("1/2")>=0 && label("Returned Bun")>=0 && buzzes==1 && eligible());
  back(NULL,NULL);paint();CHECK(active("Undo Pear"));back(NULL,NULL);paint();
  advance(700);down(NULL,"select");paint();up(NULL,"select");paint();
  CHECK(sends==1 && active("Pear") && label("Select to return")>=0);
  click("select");CHECK(sends==2 && SENT(Op,"return") && SENT(Ref,"trip-c:00000001"));
  first(false);show();CHECK(label("Queue stopped")>=0 && buzzes==1 && !eligible());
  advance(700);click("select");
  page("Pear","3","trip-c\t0\t1" CART1,"Cart 1/1");STR(State,"cart");STR(Hint,"EDIT");STR(Action,A);show();
  advance(700);click("select");CHECK(SENT(Op,"return") && label("Finishing...")>=0);
  memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"empty");STR(Title,"Cart empty");STR(Hint,"EDIT");
  NUM(Token,60);STR(Action,B);NUM(Buzz,1);STR(Ref,"trip-c:00000001");show();
  CHECK(label("Returned Pear")>=0 && label("Cart empty")>=0 && !eligible() && buzzes==2);
}
static void cart_burst(void){
  for(int fault=0;fault<5;fault++) {
    cart_page(A);move_key("down");click("select");advance(630);move_key("down");click("select");
    CHECK(sends==1 && SENT(Ref,"trip-c:00000002") && label("2 pending")>=0 && active("Milk"));
    page("Pear","3","trip-c\t0\t2" CART1 CART3,"Cart 1/2");STR(State,"cart");
    ack(B,"Pear","trip-c:00000002",false);
    if(fault==1)STR(Undo,"Different item");
    if(fault==2)STR(Ref,"trip:00000002");
    if(fault==3)STR(Rows,"trip-c\t0\t2\nB00000001\tFruit\tPear\t3\tMarket" CART3);
    if(fault==4)STR(Action,A);
    show();
    if(fault){
      CHECK(!buzzes && !eligible() && sends==1 && label("Queue stopped")>=0);
      advance(700);click("select");continue;
    }
    CHECK(active("Milk") && buzzes==1 && sends==2 && SENT(Op,"return") && SENT(Ref,"trip-c:00000001") && SENT(Token,B));
    page("Milk","1 L","trip-c\t0\t1" CART3,"Cart 1/1");STR(State,"cart");STR(Group,"Dairy");STR(Store,"East");
    STR(Hint,"EDIT");STR(Action,C);STR(Ref,"trip-c:00000001");NUM(Buzz,1);show();
    CHECK(active("Milk") && buzzes==2 && sends==2 && !eligible() && label("Returned Pear")>=0);
  }
}
static void same_menu(void){
  for(int shortTTL=0;shortTTL<2;shortTTL++) {
    burst(shortTTL);back(NULL,NULL);paint();
    CHECK(ui.menu && menu_rows()==5 && !ui.line && active("Undo Berry"));
    CHECK(label("Newest addition")==-1 && label("Select: confirm")==-1 && label("Back: dismiss")==-1);
    const char *rows[]={"Undo Berry","Cart review","Refresh","Disconnect","Exit"};
    for(int i=0;i<5;i++) {
      CHECK(!strcmp(row(i),rows[i]) && label(rows[i])>=0);
      CHECK(labels[label(rows[i])].rect.y>=38+i*37 && labels[label(rows[i])].rect.y<50+i*37);
    }
    CHECK(sends==1 && waiting==3 && !buzzes);
    back(NULL,NULL);paint();CHECK(!ui.menu && sends==1 && waiting==3 && active("Bun"));
    stop("lost");advance(800);paint();click("select");
  }
}
static void menu_actions(void){
  const char *names[]={"Undo Pear","Cart review","Refresh","Disconnect","Exit"};
  const char *ops[]={"undo","review","sync","disconnect","disconnect"};
  for(int n=1;n<5;n++) {
    start(false);click("select");back(NULL,NULL);paint();
    for(int i=1;i<=n;i++) {move_key("down");CHECK(active(names[i]) && sends==1);}
    CHECK(label("Wait")>=0 && ui.menu && !ui.exit);
    click("select");CHECK(active(names[n]) && waiting==1 && sends==1 && !ui.exit);
    down(NULL,"select");first(false);show();advance(800);up(NULL,"select");paint();
    CHECK(sends==1 && !waiting && ui.menu && !ui.exit && active(names[n]) && label("Wait")==-1);
    CHECK(eligible() && !strcmp(row(0),"Undo Pear") && !ui.request);
    click("select");CHECK(sends==2 && SENT(Op,ops[n]) && !ui.menu && ui.exit==(n==4));
    ui.exit=false;stop("setup");
  }
  start(true);click("select");back(NULL,NULL);paint();move_key("up");CHECK(active("Exit"));
  down(NULL,"down");first(true);show();CHECK(active("Exit"));up(NULL,"down");paint();
  CHECK(active("Undo Pear") && sends==1 && eligible());back(NULL,NULL);paint();CHECK(active("Lime") && sends==1);
}
static void cancel_tail(void){
  for(int shortTTL=0;shortTTL<2;shortTTL++) {
    burst(shortTTL);back(NULL,NULL);paint();CHECK(active("Undo Berry") && sends==1);
    back(NULL,NULL);paint();CHECK(active("Bun") && waiting==3);
    back(NULL,NULL);paint();click("select");CHECK(active("Berry") && waiting==2 && sends==1);
    click("select");CHECK(waiting==2 && active("Berry"));
    first(shortTTL);show();CHECK(sends==2 && SENT(Op,"check") && SENT(Ref,"trip:00000002") && active("Berry"));
    page("Berry","1 kg","trip\t0\t2" LAST,"3/5 here");ack(C,"Lime","trip:00000002",shortTTL);show();
    CHECK(sends==2 && !waiting && active("Berry") && eligible() && !strcmp(row(0),"Undo Lime"));
  }
  cart_page(A);click("select");back(NULL,NULL);paint();CHECK(label("Returning Pear")>=0 && label("Undo Pear")==-1);
  stop("lost");advance(800);paint();click("select");
}
static void paused_tail(void){
  for(int dismiss_menu=0;dismiss_menu<2;dismiss_menu++) {
    burst(false);back(NULL,NULL);paint();first(false);show();
    CHECK(active("Undo Berry") && sends==2 && SENT(Ref,"trip:00000002"));
    if(!dismiss_menu)down(NULL,"select");
    page("Berry","1 kg","trip\t0\t2" LAST,"3/5 here");ack(C,"Lime","trip:00000002",false);show();
    CHECK(active("Undo Berry") && waiting==1);
    if(!dismiss_menu){
      CHECK(sends==2 && !ui.request);
      up(NULL,"select");paint();CHECK(sends==2 && !waiting && active("Berry") && eligible() && !strcmp(row(0),"Undo Lime"));
    }else{
      CHECK(sends==3 && SENT(Op,"check") && SENT(Ref,"trip:00000003") && SENT(Token,C));
      back(NULL,NULL);paint();CHECK(sends==3 && !ui.menu && waiting==1 && active("Bun"));
      page("Bun","","trip\t0\t1" R4,"4/5 here");STR(Group,"Bread");ack(D,"Berry","trip:00000003",false);show();
      CHECK(!waiting && active("Bun") && eligible());
    }
  }
}
static void menu_drain(void){
  for(int mode=0;mode<3;mode++) {
    burst(false);back(NULL,NULL);paint();move_key("down");move_key("down");
    CHECK(active("Refresh") && sends==1);first(false);show();
    CHECK(active("Refresh") && label("Undo Berry")>=0 && sends==2 && waiting==2);
    down(NULL,"select");page("Berry","1 kg","trip\t0\t2" LAST,"3/5 here");ack(C,"Lime","trip:00000002",false);show();
    CHECK(active("Refresh") && label("Undo Berry")>=0 && sends==3 && waiting==1);
    CHECK(SENT(Op,"check") && SENT(Ref,"trip:00000003"));
    if(mode){up(NULL,"select");paint();move_key("up");move_key("up");CHECK(active("Undo Berry"));}
    if(mode==1){click("select");CHECK(sends==3 && label("Undo requested")>=0);}
    page("Bun","","trip\t0\t1" R4,"4/5 here");STR(Group,"Bread");ack(D,"Berry","trip:00000003",false);show();
    if(mode==1){
      CHECK(sends==4 && SENT(Op,"undo") && SENT(Token,D));
      page("Berry","1 kg","trip\t0\t2" LAST,"3/5 here");STR(Hint,"EDIT");STR(Action,A);show();
      CHECK(active("Berry") && label("Undone Berry")>=0);continue;
    }
    if(!mode)up(NULL,"select");
    paint();CHECK(active(mode?"Undo Berry":"Refresh") && sends==3 && eligible() && !waiting);
    back(NULL,NULL);paint();CHECK(active("Bun") && sends==3);
    back(NULL,NULL);paint();CHECK(active("Undo Berry") && sends==3);back(NULL,NULL);paint();
  }
}
static void menu_guard(void){
  linked=false;start(false);click("select");back(NULL,NULL);paint();back(NULL,NULL);paint();click("select");
  CHECK(waiting==1 && sends==1 && active("Lime"));
  first(false);show();advance(800);down(NULL,"select");advance(649);CHECK(sends==1);
  advance(1);paint();CHECK(sends==1 && label("Back: list")>=0);
  up(NULL,"select");back(NULL,NULL);paint();back(NULL,NULL);paint();CHECK(active("Undo Pear"));
  click("select");CHECK(sends==2 && SENT(Op,"undo") && SENT(Token,B));
  page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,C);show();
  CHECK(sends==2 && !waiting && !eligible() && active("Pear"));
  advance(800);click("select");advance(800);down(NULL,"select");advance(700);
  paint();CHECK(label("Back: list")>=0 && sends==3);
  first(false);show();up(NULL,"select");paint();CHECK(sends==3 && !waiting && active("Lime") && eligible());
}
static void inflight_undo(void){
  for(int shortTTL=0;shortTTL<2;shortTTL++) for(int timing=0;timing<4;timing++) {
    start(shortTTL);click("select");back(NULL,NULL);
    if(timing==1){first(shortTTL);show();}
    paint();CHECK(active("Undo Pear"));
    if(timing==2){down(NULL,"select");first(shortTTL);show();advance(800);up(NULL,"select");paint();}
    else if(timing==3){
      first(shortTTL);show();CHECK(active("Undo Pear"));back(NULL,NULL);paint();
      CHECK(sends==1 && active("Lime") && eligible());continue;
    }else click("select");
    if(!timing){
      CHECK(sends==1 && label("Undo requested")>=0 && label("Pear")>=0 && !buzzes);
      advance(700);click("select");back(NULL,NULL);paint();CHECK(waiting==1 && sends==1 && label("Undo requested")>=0);
      first(shortTTL);show();
    }
    CHECK(!waiting && sends==2 && SENT(Op,"undo") && SENT(Token,B) && SENT(Ref,"") && label("Undoing...")>=0);
    first(shortTTL);NUM(Seq,ui.seq-1);show();CHECK(sends==2 && label("Undoing...")>=0);
    down(NULL,"select");page("Pear","3","trip\t0\t4" ALL,"1/5 here");
    STR(Hint,"EDIT");STR(Action,C);if(shortTTL)NUM(Token,60);
    show();up(NULL,"select");paint();click("select");
    CHECK(sends==2 && !eligible() && active("Pear") && label("Undone Pear")>=0 && !ui.request);
  }
}
static void undo_failures(void){
  for(int fault=0;fault<16;fault++) {
    start(false);click("select");back(NULL,NULL);paint();click("select");
    first(false);
    if(fault<6){
      switch(fault){
        case 0:STR(Ref,"trip:00000002");show();break;
        case 1:STR(State,"unknown");show();break;
        case 2:STR(Undo,"");show();break;
        case 3:connection(false);break;
        case 4:advance(29000);break;
        case 5:memset(&in,0,sizeof in);STR(State,"sample");show();break;
      }
    }else{
      if(fault==6)send_error=1;
      show();send_error=0;CHECK(sends==2 && SENT(Op,"undo"));
      switch(fault){
        case 7:advance(29000);break;
        case 8:connection(false);break;
        case 9:memset(&in,0,sizeof in);STR(State,"ready");show();break;
        case 10:NUM(Seq,ui.seq);STR(State,"stale");show();break;
        case 11:page("Pear","3","trip\t0\t4\nb00000009\tFruit\tPear\t3" R2 R3 R4,"1/5 here");STR(Hint,"EDIT");STR(Action,C);show();break;
        case 12:dropped(1,NULL);break;
        default:
          page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,C);
          if(fault==13)STR(Ref,"trip:00000002");
          if(fault==14)STR(Action,A);
          if(fault==15)STR(Undo,"Pear\0more");
          if(fault==15)in.v[MESSAGE_KEY_Undo].length+=5;
          show();break;
      }
    }
    connection(true);advance(1000);first(false);show();
    CHECK(!ui.request && !eligible() && !waiting && sends==(fault<6?1:2));
    CHECK(label(fault<6?"Queue stopped":"Undo uncertain")>=0 && label("Pear")>=0);
    click("select");CHECK(SENT(Op,"sync"));
    bool recovering=fault==3 || fault==4 || fault==6 || fault==7 || fault==8 || fault==9 || fault==12;
    CHECK(SENT(Token,recovering ? "recover" : "") && SENT(Ref,recovering ? "trip:00000002" : ""));
    if (recovering) {memset(&in,0,sizeof in);STR(State,"setup");NUM(Seq,ui.seq);show();}
  }
  start(true);click("select");back(NULL,NULL);paint();first(true);show();down(NULL,"select");
  memset(&in,0,sizeof in);STR(State,"sample");show();up(NULL,"select");paint();
  CHECK(!eligible() && sends==1 && !ui.request && label("Undo Pear")==-1);
  advance(800);click("select");CHECK(SENT(Op,"sync"));
}
static void menu_interleavings(void){
  #define IDENTICAL "\nb00000002\tFruit\tPear\t3"
  for(int fault=0;fault<9;fault++) {
    advance(800);sync_now();page("Pear","3","trip\t0\t3" R1 IDENTICAL R3,"0/3 here");
    STR(Hint,"EDIT");STR(Action,A);show();sends=buzzes=0;
    click("select");advance(630);click("select");back(NULL,NULL);paint();
    CHECK(active("Undo Pear") && !strcmp(undo_pick.target.ref,"trip:00000002"));
    if(fault==1 || fault==6)move_key("down");
    if(fault==8){move_key("up");back(NULL,NULL);paint();back(NULL,NULL);paint();CHECK(active("Undo Pear"));}
    down(NULL,"select");back(NULL,NULL);CHECK(ui.menu);
    page("Berry","1 kg","trip\t1\t2" IDENTICAL R3,"1/3 here");ack(B,"Pear","trip:00000001",false);
    if(fault==2)STR(Ref,"trip:00000002");
    if(fault==3)STR(Rows,"trip\t1\t2" R1 R3);
    if(fault==4)STR(Action,A);
    if(fault==5){page("Pear","3","trip\t0\t3" R1 IDENTICAL R3,"0/3 here");STR(Hint,"EDIT");STR(Action,B);STR(Notice,"unsent");}
    if(fault==6 || fault==7){
      connection(false);paint();CHECK(!ui.menu && label("Queue stopped")>=0 && stopped==2);
      connection(true);advance(1200);CHECK(sends==2 && SENT(Token,"recover"));
      page("Pear","3","trip\t0\t3" R1 IDENTICAL R3,"0/3 here");STR(Hint,"EDIT");STR(Action,B);STR(Notice,"reconciled");
    }
    show();advance(800);up(NULL,"select");paint();
    if(!fault || fault==8){
      CHECK(!waiting && sends==1 && eligible() && active("Pear") && label("Canceled Pear")>=0);
      CHECK(!strcmp(aisle.rows[focus()].ref,"trip:00000002") && !ui.menu && !ui.offer[0]);
      continue;
    }
    if(fault==1){
      CHECK(active("Cart review") && waiting==1 && sends==2 && SENT(Ref,"trip:00000002"));
      move_key("up");down(NULL,"select");
      page("Berry","1 kg","trip\t0\t1\nb00000003\tFruit\tBerry\t1 kg","2/3 here");ack(C,"Pear","trip:00000001",false);
      show();up(NULL,"select");paint();CHECK(buzzes==1 && sends==2 && stopped==1);
    }else CHECK(!buzzes && sends==(fault>5?2:1));
    CHECK(!ui.menu && !ui.offer[0] && !waiting && !eligible() && !ui.request && !ui.exit);
    if(fault<5){CHECK(label("Queue stopped")>=0 && label("Pear")>=0);click("select");CHECK(SENT(Op,"sync"));}
    // A changed precheck retains the previous Berry cursor; a reconnect
    // uses the new recovery page's selection. Neither may act on release.
    else CHECK(active(fault==5?"Berry":"Pear") && label("Queue cleared")>=0 && !stopped);
  }
}
static void duplicate_picks(void){
  #define TWIN "\nb00000002\tFruit\tPear\t12"
  advance(800);sync_now();page("Pear","3","trip\t0\t3" R1 TWIN R3,"0/3 here");STR(Hint,"EDIT");STR(Action,A);show();sends=0;
  click("select");advance(630);click("select");back(NULL,NULL);paint();
  CHECK(active("Undo Pear") && label("12")>=0);click("select");
  CHECK(sends==1 && waiting==1 && label("Canceled Pear")>=0 && label("12")>=0);
  page("Berry","1 kg","trip\t1\t2" TWIN R3,"1/3 here");ack(B,"Pear","trip:00000001",false);show();
  CHECK(sends==1 && active("Pear") && label("12")>=0);
  advance(800);click("select");CHECK(sends==2 && SENT(Ref,"trip:00000002"));
  back(NULL,NULL);paint();click("select");
  page("Berry","1 kg","trip\t0\t1\nb00000003\tFruit\tBerry\t1 kg","2/3 here");ack(C,"Pear","trip:00000002",false);show();
  CHECK(sends==3 && SENT(Op,"undo") && SENT(Token,C));
  page("Pear","3","trip\t0\t2" R1 R3,"1/3 here");STR(Hint,"EDIT");STR(Action,D);show();
  CHECK(label("Undo uncertain")>=0 && !eligible());advance(800);click("select");
}
static void last_pick(void){
  for(int fault=0;fault<4;fault++) {
    advance(900);sync_now();page("Pear","3","trip\t0\t1" R1,"3/4 here");STR(Hint,"EDIT");STR(Action,A);show();sends=0;
    click("select");back(NULL,NULL);down(NULL,"select");paint();up(NULL,"select");paint();
    CHECK(active("Undo Pear") && sends==1);
    down(NULL,"select");memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"done");STR(Store,"Market");
    STR(Progress,"4/4 here");STR(Title,"All collected");NUM(Token,400);ack(B,"Pear","trip:00000001",false);
    if(fault==1)STR(Title,"Store clear");
    if(fault==2)STR(Rows,"trip\t0\t1" R1);
    if(fault==3)NUM(Token,0);
    show();up(NULL,"select");paint();
    if(fault){CHECK(sends==1 && !eligible() && label("Queue stopped")>=0);advance(800);click("select");continue;}
    CHECK(sends==2 && SENT(Op,"undo") && SENT(Token,B));
    page("Pear","3","trip\t0\t1" R1,"3/4 here");STR(Hint,"EDIT");STR(Action,C);show();
    CHECK(active("Pear") && label("Undone Pear")>=0);
  }
}
static void normal_shopping(void){
  start(false);
  CHECK(label("EDIT")==-1 && label("READ ONLY")==-1 && label("Select to add")>=0);
  CHECK(labels[label("Fruit")].rect.w==190);
  back(NULL,NULL);paint();CHECK(label("Pantry")>=0 && label("EDIT CART")==-1 && active("Cart review"));
  back(NULL,NULL);paint();
  cart_page(A);CHECK(label("EDIT")==-1 && label("Select to return")>=0);
  back(NULL,NULL);paint();CHECK(active("Undo Pear"));click("select");
  CHECK(SENT(Op,"undo") && label("Cart")>=0 && label("EDIT CART")==-1 && label("Undoing...")>=0);
  stop("setup");sync_now();memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"done");STR(Title,"All collected");
  STR(Progress,"4/4 here");NUM(Token,300);STR(Hint,"EDIT");show();
  CHECK(label("4/4 here")>=0 && label("All collected")>=0 && label("EDIT  /  4/4 here")==-1);
  start(true);CHECK(label("DEMO")==-1 && label("Select to add")>=0);back(NULL,NULL);paint();
  CHECK(label("Pantry")>=0);back(NULL,NULL);paint();
}
static void locked_shopping(void){
  start(false);sync_now();page("Pear","3","trip\t0\t4" ALL,"1/5 here");show();
  CHECK(label("View only")>=0 && label("Trip changed or locked")>=0 && label("Select: refresh")>=0);
  CHECK(label("Select to add")==-1 && !eligible());click("select");CHECK(SENT(Op,"sync") && SENT(Token,""));
  page("Pear","3","trip\t0\t4" ALL,"1/5 here");show();
  CHECK(label("Trip changed or locked")>=0 && !eligible());
  back(NULL,NULL);paint();CHECK(label("View only")>=0 && active("Cart review"));back(NULL,NULL);paint();
  cart_page(NULL);CHECK(label("Trip changed or locked")>=0 && label("View only")>=0 && label("Select to return")==-1);
  click("select");CHECK(SENT(Op,"sync") && SENT(Token,""));
  memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"empty");STR(Title,"Cart empty");NUM(Token,300);show();
  CHECK(label("View only")>=0 && label("Trip changed or locked")>=0 && label("Check phone; reconnect")>=0);
  CHECK(label("Cart empty")>=0 && !eligible());
  memset(&in,0,sizeof in);STR(State,"setup");show();cart_page(NULL);
  // A watch restart can lose display history while the phone remains locked.
  CHECK(label("View only")>=0 && label("Select: refresh")>=0 && !eligible());
  CHECK(label("Trip changed or locked")>=0);click("select");CHECK(SENT(Op,"sync") && SENT(Token,""));
  const char *states[]={"solo","replaced","unknown","conflict","blocked","invalid"};
  const char *messages[]={"Solo trip only","Trip changed","Verify cart","Cart changed","Request blocked","Invalid reply"};
  for(int i=0;i<6;i++) {
    sync_now();memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,states[i]);show();
    CHECK(label(messages[i])>=0 && !snapshot() && !eligible());
    CHECK(label("Select to add")==-1 && label("Select to return")==-1);
    if(i==3) CHECK(label("View only")>=0 && label("Check phone; reconnect")>=0);
    if(i<2) CHECK(label(i ? "Select: reload trip" : "Use a solo trip")>=0);
    if(i==2) CHECK(label("Check phone. Do not retry.")>=0);
  }
  stop("setup");advance(700);
}
static void resynced(void){
  for(int mode=0;mode<5;mode++) {
    start(false);
    if(mode==0 || mode==1)burst(false);
    if(mode==2){click("select");back(NULL,NULL);paint();click("select");CHECK(undo_pick.phase==DEFER);}
    if(mode==3){cart_page(A);click("select");}
    if(mode==4){sync_now();}
    int before=sends;advance(700);down(NULL,"select");
    if(mode==3){page("Pear","3","trip-c\t0\t3" CART1 CART2 CART3,"Cart 1/3");STR(State,"cart");}
    else page("Lime","2","trip\t0\t3" NEXT,"2/5 here");
    STR(Hint,"EDIT");STR(Action,B);STR(Notice,mode==4?"changed":mode==0?"unsent":mode==3?"skipped":"reconciled");show();
    up(NULL,"select");paint();CHECK(!waiting && !stopped && !ui.request && !eligible() && !buzzes);
    CHECK(undo_pick.phase==CLOSED && sends==before && paper[195]==GColorYellow);
    CHECK(label(mode==4?"Trip updated":mode==0?"Changed: not sent":mode==3?"Not sent":"Cart rechecked")>=0);
    if(mode<2)CHECK(label("Queue cleared")>=0 && active("Bun"));
    click("select");CHECK(sends==before);advance(4300);paint();
    CHECK(label(mode==3?"Select to return":"Select to add")>=0);
    click("select");CHECK(sends==before+1 && SENT(Token,B) && SENT(Op,mode==3?"return":"check"));
    stop("unknown");advance(800);paint();click("select");
  }
  for(int i=0;i<8;i++) {
    start(false);click("select");page("Lime","2","trip\t0\t3" NEXT,"2/5 here");
    STR(Hint,"EDIT");STR(Action,i==0?A:B);STR(Notice,i==1?"other":"reconciled");
    if(i==2)STR(Undo,"Pear");
    if(i==3)NUM(Buzz,1);
    if(i==4)STR(Ref,"trip:00000001");
    if(i==5)NUM(Token,0);
    if(i==6)STR(Rows,"other\t0\t3" NEXT);
    if(i==7)STR(Store,"");
    show();CHECK(!buzzes && !eligible() && sends==1 && stopped==1);advance(800);click("select");
  }
}
static void lost_queue(void){
  for(int mode=0;mode<7;mode++) {
    burst(false);uint32_t prev=ui.seq;
    if(mode==0 || mode==4) {connection(false);paint();advance(2000);CHECK(sends==1);connection(true);}
    if(mode==1 || mode==5 || mode==6)dropped(1,NULL);
    if(mode==2)out_failed(&out,1,NULL);
    if(mode==3)advance(29000);
    paint();CHECK(!waiting && !eligible() && label("Queue stopped")>=0 && label("Checking cart...")>=0);
    if(mode==5){memset(&in,0,sizeof in);STR(State,"expired");show();advance(3000);CHECK(sends==1);click("select");continue;}
    advance(1800);paint();CHECK(sends==2 && SENT(Op,"sync") && SENT(Token,"recover") && !waiting && !eligible());
    first(false);NUM(Seq,prev);show();CHECK(!buzzes && sends==2 && ui.request);
    if(mode==4){out_failed(&out,1,NULL);advance(90000);CHECK(sends==2);connection(true);advance(1800);CHECK(sends==3 && SENT(Token,"recover"));}
    page("Lime","2","trip\t0\t3" NEXT,"2/5 here");STR(Hint,"EDIT");STR(Action,B);
    if(mode==6)STR(Undo,"Pear");else STR(Notice,"reconciled");
    show();CHECK(!buzzes && !eligible() && !waiting && !ui.request);
    if(mode==6){CHECK(!ui.edit);advance(700);click("select");
      memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"setup");show();continue;}
    CHECK(label("Cart rechecked")>=0 && label("Queue cleared")>=0);
    int n=sends;advance(4500);paint();CHECK(sends==n && label("Select to add")>=0);
  }
  start(false);move_key("down");move_key("down");back(NULL,NULL);paint();move_key("down");click("select");
  CHECK(SENT(Op,"sync") && SENT(Ref,"trip:00000003"));stop("setup");advance(700);
}
static void sync_faults(void){
  const char *errors[]={"auth","invalid","solo","replaced","expired","blocked","unknown","offline","timeout"};
  const char *labels[]={"Access denied","Invalid reply","Solo trip only","Trip changed","Session expired","Request blocked","Verify cart","Network error","Timed out"};
  for(int n=0;n<9;n++){
    burst(false);memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,errors[n]);show();
    CHECK(label("Queue stopped")>=0 && label(labels[n])>=0 && !waiting && !eligible() && !buzzes);
    advance(90000);CHECK(sends==1);
    connection(false);connection(true);advance(1450);
    if(n>=6) {
      CHECK(sends==2 && SENT(Op,"sync") && SENT(Token,"recover"));
      page("Lime","2","trip\t0\t3" NEXT,"2/5 here");STR(Hint,"EDIT");STR(Action,B);STR(Notice,"reconciled");show();
      CHECK(!buzzes && !eligible() && ui.edit && label("Queue cleared")>=0);
    }else{
      CHECK(sends==1);paint();click("select");CHECK(sends==2 && SENT(Op,"sync"));
    }
  }
}
static void link_recovery(void){
  for(int mode=0;mode<5;mode++) {
    start(false);click("select");
    if(mode==1 || mode==2){first(false);show();advance(750);back(NULL,NULL);paint();click("select");CHECK(SENT(Op,"undo"));}
    if(mode==3){back(NULL,NULL);paint();click("select");first(false);show();CHECK(undo_pick.phase==UNDOING);}
    int n=sends;
    if(mode==0 || mode==2){memset(&in,0,sizeof in);STR(State,"ready");show();}
    else dropped(1,NULL);
    paint();CHECK(!eligible() && !waiting && label(mode==0 || mode==4 ? "Queue stopped" : "Undo uncertain")>=0);
    if(mode==4){back(NULL,NULL);paint();move_key("up");move_key("up");advance(1700);paint();CHECK(active("Disconnect"));click("select");
      advance(2000);CHECK(sends==n+1 && SENT(Op,"disconnect"));memset(&in,0,sizeof in);STR(State,"setup");NUM(Seq,ui.seq);show();continue;}
    advance(1800);CHECK(sends==n+1 && SENT(Op,"sync") && SENT(Token,"recover"));
    memset(&in,0,sizeof in);STR(State,"ready");show();advance(2000);CHECK(sends==n+1);
    page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,C);STR(Notice,"reconciled");
    int pulses=buzzes;show();CHECK(!eligible() && buzzes==pulses && label("Cart rechecked")>=0 && !ui.request);
  }
}
static void lost_refresh(void){
  start(false);move_key("down");back(NULL,NULL);paint();move_key("down");click("select");
  CHECK(sends==1 && SENT(Op,"sync") && SENT(Ref,"trip:00000002"));
  uint32_t seq=ui.seq;
  memset(&in,0,sizeof in);STR(State,"ready");show();connection(true);advance(1000);
  CHECK(sends==1 && ui.seq==seq && ui.request);
  AppTimer *original=timer;unsigned due=timer->due;
  const char *notice_states[]={"ready","setup","expired","sample","confirm","confirmCart"};
  for(int n=0;n<6;n++) {
    memset(&in,0,sizeof in);STR(State,notice_states[n]);NUM(Seq,0);show();
    CHECK(sends==1 && ui.request && ui.seq==seq && timer==original && timer->due==due);
  }
  dropped(1,NULL);advance(1550);CHECK(sends==1 && ui.request && ui.seq==seq && timer==original && timer->due==due);
  advance(due-clock_ms-1);dropped(1,NULL);CHECK(ui.request && timer->due==due);
  advance(1201);CHECK(sends==2 && SENT(Op,"sync") && SENT(Token,"recover") && SENT(Ref,"trip:00000002"));
  due=timer->due;advance(700);dropped(1,NULL);advance(due-clock_ms-1);dropped(1,NULL);
  CHECK(sends==2 && ui.request && timer && timer->due==due);
  advance(1);CHECK(!ui.request && !timer);advance(90000);CHECK(sends==2 && !eligible());
  connection(true);advance(1600);CHECK(sends==3 && SENT(Op,"sync"));
  page("Lime","2","trip\t0\t3" NEXT,"2/5 here");STR(Hint,"EDIT");STR(Action,B);STR(Notice,"reconciled");show();
  CHECK(!eligible() && !buzzes && active("Lime"));
  connection(false);connection(true);memset(&in,0,sizeof in);STR(State,"ready");show();
  CHECK(sends==4 && SENT(Op,"sync"));advance(1000);CHECK(sends==4);
}
static void late_drop(void){
  burst(false);connection(false);connection(true);
  advance(200);dropped(1,NULL);advance(950);dropped(1,NULL);
  CHECK(sends==1 && !waiting && !ui.request);
  advance(50);paint();CHECK(sends==2 && SENT(Op,"sync") && SENT(Token,"recover"));
  CHECK(label("Pear")>=0 && label("Queue stopped")>=0 && !eligible());
  uint32_t seq=ui.seq;unsigned due=timer->due;
  dropped(1,NULL);advance(3500);dropped(1,NULL);
  CHECK(sends==2 && ui.request && ui.seq==seq && timer && timer->due==due && stopped==3);
  page("Lime","2","trip\t0\t3" NEXT,"2/5 here");STR(Hint,"EDIT");STR(Action,B);STR(Notice,"reconciled");show();
  CHECK(active("Lime") && !stopped && !ui.request && !timer && !buzzes && label("Queue cleared")>=0);
  advance(59000);CHECK(sends==2); // No recovery retry before the independent idle refresh.
  burst(false);connection(false);connection(true);advance(1200);CHECK(sends==2);
  memset(&in,0,sizeof in);NUM(Seq,ui.seq-1);out_failed(&in,1,NULL);CHECK(ui.request && timer);
  out_failed(&out,1,NULL);CHECK(!ui.request && !timer && stopped==3);advance(100000);CHECK(sends==2);
  back(NULL,NULL);paint();move_key("up");move_key("up");click("select");CHECK(SENT(Op,"disconnect"));
  memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"setup");show();
}
static void recovery_notices(void){
  for(int mode=0;mode<5;mode++) {
    burst(false);connection(false);connection(true);advance(200);
    const char *prompt=mode%2?"confirmCart":"confirm";
    for(int stage=0;stage<3;stage++) {
      AppTimer *original=timer;unsigned due=timer?timer->due:0;
      uint32_t seq=ui.seq;
      CHECK((stage==1)==(ui.request!=NULL) && (stage!=2)==(timer!=NULL));
      for(int n=0;n<16;n++) {
        memset(&in,0,sizeof in);
        if(n<8) {
          STR(State,prompt);
          if(n)STR(Hint,n==1?"a1234567":"A1B2C3D4");
          if(n>0 && n!=2)STR(Token,n==3?"short":A);
          if(n==4)NUM(Token,500);
          if(n==5)NUM(Seq,0);
          if(n==6)STR(Action,C);
          if(n==7)STR(Seq,"bad");
        }else if(n==8)STR(State,"unknown");
        else if(n==9){STR(State,"linked");STR(Token,A);}
        else if(n==10){STR(State,"ready");NUM(Seq,0);}
        else if(n==11){STR(State,"ready");STR(Notice,"changed");}
        else if(n==12){STR(State,"setup");NUM(Buzz,1);}
        else if(n==13){STR(State,"expired");STR(Hint,"EDIT");}
        else if(n==14){STR(State,"sample");STR(Token,B);}
        show();
        CHECK(stopped==3 && lost_count==3 && label("Queue stopped")>=0);
        CHECK(label("Pear")>=0 && label("Lime")>=0 && label("Berry")>=0);
        CHECK(timer==original && (!timer || timer->due==due) && ui.seq==seq && !expiry);
        CHECK((stage==1)==(ui.request!=NULL) && sends==(stage?2:1) && !waiting && !buzzes);
      }
      if(mode<4 && stage==mode/2) {
        memset(&in,0,sizeof in);STR(State,prompt);STR(Hint,"A1B2C3D4");STR(Token,A);show();
        CHECK(!stopped && !lost_count && !timer && !ui.request && is(prompt) && active("A1B2C3D4"));
        advance(40000);CHECK(sends==stage+1 && expiry);click("select");
        CHECK(SENT(Op,mode%2?"approveCart":"approve") && SENT(Token,A));stop("setup");break;
      }
      if(stage==0){advance(1000);CHECK(sends==2 && SENT(Token,"recover"));}
      else if(stage==1){advance(39000);CHECK(!ui.request && !timer);}
      else {advance(90000);CHECK(sends==2);memset(&in,0,sizeof in);STR(State,"setup");show();CHECK(!stopped && !lost_count);}
    }
  }
}
static void recovery_warning(void){
  const char *failure[]={"offline","timeout","weird","invalid","", "unknown"};
  for(int n=0;n<14;n++) {
    burst(false);connection(false);connection(true);advance(1200);
    CHECK(sends==2 && SENT(Token,"recover"));
    if(n<6){memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,failure[n]);}
    else {
      page("Lime","2","trip\t0\t3" NEXT,"2/5 here");STR(Hint,"EDIT");STR(Action,B);STR(Notice,"reconciled");
      if(n==6)STR(Rows,"broken");
      if(n==7)NUM(Token,0);
      if(n==8)STR(Action,"bad");
      if(n==9)STR(Progress,"0/1 here");
      if(n==10)STR(Undo,"Pear");
      if(n==11)STR(Notice,"unexpected");
      if(n==12){STR(State,"done");STR(Title,"All collected");}
      if(n==13){memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"empty");STR(Title,"not empty");NUM(Token,50);}
    }
    show();CHECK(!ui.request && !eligible() && !waiting && !buzzes);
    advance(90000);paint();CHECK(sends==2 && stopped==3 && label("Queue stopped")>=0);
    CHECK(label("Pear")>=0 && label("Lime")>=0 && label("Berry")>=0 && label("Select: refresh")>=0);
    if(n%2)click("select");else {connection(false);connection(true);advance(1200);}
    CHECK(sends==3 && SENT(Op,"sync") && SENT(Token,"recover"));
    page("Lime","2","trip\t0\t3" NEXT,"2/5 here");
    if(n!=3){STR(Hint,"EDIT");STR(Action,C);STR(Notice,"reconciled");}
    show();CHECK(!stopped && !lost_count && !waiting && !buzzes && !eligible() && active("Lime"));
    CHECK(label(n==3?"View only":"Queue cleared")>=0);
  }
  const char *reset[]={"setup","expired","auth","replaced","solo","closed","blocked"};
  for(int n=0;n<10;n++) {
    start(false);click("select");first(false);show();advance(800);back(NULL,NULL);paint();click("select");
    CHECK(SENT(Op,"undo"));dropped(1,NULL);advance(1200);
    memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"offline");show();advance(900);paint();
    CHECK(label("Undo uncertain")>=0 && label("Pear")>=0 && !eligible());
    if(n==9){back(NULL,NULL);paint();move_key("up");move_key("up");click("select");CHECK(SENT(Op,"disconnect"));}
    else if(n<7){click("select");CHECK(SENT(Token,"recover") && label("Undo uncertain")>=0);}
    memset(&in,0,sizeof in);if(n<7 || n==9)NUM(Seq,ui.seq);STR(State,n<7?reset[n]:n==8?"expired":"setup");show();
    CHECK(!lost_count && !stopped && !ui.request && label("Pear")==-1 && !eligible());
  }
}
static void view_wait_expiry(void){
  for(int approve=0;approve<=1;approve++){
    stop("noLogin");advance(800);paint();click("select");
    page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"V" A);NUM(Token,3);show();
    advance(700);if(!approve){back(NULL,NULL);paint();}
    click(approve?"up":"select");int n=sends, pulses=buzzes;
    CHECK(active("Pear") && expiry && !ui.edit && !waiting && label("Loading...")==-1);
    click("select");advance(3000);paint();CHECK(is("expired") && !ui.request && !ui.permission[0] && label("Pear")==-1);
    page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,B);show();
    CHECK(!snapshot() && !ui.edit && !ui.token[0] && sends==n && buzzes==pulses);
  }
}
static void remember_boundary(void){
  int pulses=buzzes;
  for(int fault=0;fault<14;fault++){
    stop("noLogin");advance(800);paint();click("select");CHECK(SENT(Op,"launch"));
    if(fault<=5){
      page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"V" A);show();advance(800);
      CHECK(label("Update sign-in?")>=0 && label("Up: allow cart")>=0 && label("Back: view only")>=0);
      if(!fault || fault==1){
        back(NULL,NULL);paint();CHECK(active("Pear") && !ui.edit);
        if(fault){back(NULL,NULL);paint();move_key("down");click("select");CHECK(SENT(Op,"review"));}
        else{click("select");CHECK(SENT(Op,"sync"));}
      }else{
        int before=sends;click("select");click("down");CHECK(sends==before && label("Up: allow cart")>=0);
        if(fault==2){back(NULL,NULL);paint();CHECK(sends==before && active("Pear") && !ui.edit);continue;}
        click("up");CHECK(SENT(Op,"rememberShop") && SENT(Token,A));
        if(fault==5){
          memset(&in,0,sizeof in);STR(State,"ready");show();connection(true);advance(5000);CHECK(sends==before+1 && ui.request);
          memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"saveUnknown");show();
          CHECK(label("Save uncertain")>=0 && !snapshot() && !ui.edit && !ui.token[0]);continue;
        }
      }
    }
    page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,fault==3?"EDIT":"SHOP");
    if(fault!=6)STR(Action,fault==4?A:fault==7?"bad":B);
    if(fault==8)STR(Undo,"Old");
    if(fault==9)NUM(Buzz,1);
    if(fault==10)STR(Ref,"trip:00000001");
    if(fault==11)STR(Notice,"changed");
    if(fault==12)STR(State,"done");
    if(fault==13)NUM(Token,0);
    show();CHECK(!ui.edit && !ui.token[0] && !eligible() && !snapshot() && !waiting && buzzes==pulses);
  }
  stop("setup");advance(800);
}
static void approval_boundary(void){
  for(int fault=0;fault<7;fault++) {
    stop("noLogin");advance(800);paint();click("select");CHECK(SENT(Op,"launch"));
    if(fault){
      page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"V" A);show();advance(800);
      if(fault==1 || fault==6){back(NULL,NULL);paint();}
      if(fault==1){click("select");CHECK(SENT(Op,"sync"));}
      else if(fault==6){back(NULL,NULL);paint();move_key("down");move_key("down");click("select");CHECK(SENT(Op,"sync"));}
      else {
        click("up");CHECK(SENT(Op,"rememberShop"));
        if(fault==5){
          int before=sends;memset(&in,0,sizeof in);STR(State,"ready");show();connection(true);advance(1000);
          CHECK(sends==before && ui.request && !strcmp(ui.request,"rememberShop"));
          memset(&in,0,sizeof in);STR(State,"setup");show();
        }
      }
    }
    page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,fault==0||fault==1||fault==6?"EDIT":"SHOP");STR(Action,fault==2 ? A : B);
    if(fault==3) STR(Undo,"Old");
    if(fault==4) NUM(Buzz,1);
    show();CHECK(!ui.edit && !ui.token[0] && !eligible() && !snapshot());
  }
  stop("setup");advance(800);
}
static void saved_launch(void){
  pebble_main();sync_now();uint32_t old=ui.seq;
  advance(3100);memset(&ui,0,sizeof ui);pebble_main();
  sends=0;connection(true);advance(850);CHECK(sends==1 && SENT(Op,"launch") && SENT(Token,"") && SENT(Ref,""));
  page("Pear","3","trip\t0\t4" ALL,"1/5 here");NUM(Seq,old);STR(Hint,"V" D);show();
  CHECK(ui.seq!=old && ui.request && !ui.permission[0] && !snapshot());
  memset(&in,0,sizeof in);STR(State,"ready");show();advance(900);CHECK(sends==1);
  page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"V" A);show();
  CHECK(label("Update sign-in?")>=0 && label("Up: allow cart")>=0 && label("Back: view only")>=0 && !ui.edit);
  CHECK(label("Switch planned stores")>=0 && label("Shared trips ask again")>=0);
  for(int i=0,end=0;i<nlabels;i++) {
    GRect box=labels[i].rect;
    CHECK(box.y>=end && box.y+box.h<=228 && box.x>=0 && box.x+box.w<=200);
    CHECK(text_width(labels[i].text,labels[i].font)<=box.w && atoi(labels[i].font)<=box.h);
    end=box.y+box.h;
  }
  click("up");advance(165);click("up");CHECK(sends==1 && !ui.request);
  advance(700);click("select");CHECK(sends==1);back(NULL,NULL);paint();CHECK(label("View only")>=0 && active("Pear"));
  click("select");CHECK(sends==2 && SENT(Op,"sync") && SENT(Token,""));
  page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"V" B);show();advance(700);
  CHECK(label("Back: update sign-in")>=0 && !ui.asking);
  back(NULL,NULL);paint();CHECK(active("Update sign-in") && menu_rows()==5);
  click("select");CHECK(sends==2 && label("Add, return and undo")>=0 && label("Up: allow cart")>=0);
  click("up");CHECK(sends==2);advance(700);click("up");
  CHECK(sends==3 && SENT(Op,"rememberShop") && SENT(Token,B) && SENT(Ref,""));
  down(NULL,"select");page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"SHOP");STR(Action,C);show();
  advance(700);up(NULL,"select");CHECK(sends==3 && ui.edit && !waiting && !eligible());
  click("select");CHECK(sends==4 && SENT(Op,"check") && SENT(Token,C));first(false);show();
  stop("setup");advance(800);paint();CHECK(label("Disconnected")>=0 && label("No saved login")==-1);
  // A phone-side disconnect while the watch is open must stay disconnected.
  sends=0;connection(false);connection(true);advance(1000);memset(&in,0,sizeof in);STR(State,"ready");show();
  CHECK(!sends && !ui.request);click("select");CHECK(sends==1 && SENT(Op,"launch"));
  memset(&in,0,sizeof in);STR(State,"noLogin");NUM(Seq,ui.seq);show();advance(800);
  memset(&in,0,sizeof in);STR(State,"ready");show();CHECK(!ui.request && is("noLogin"));
  CHECK(label("No saved login")>=0);back(NULL,NULL);paint();
  CHECK(active("Refresh") && label("Exit")>=0);click("select");CHECK(SENT(Op,"launch"));
  memset(&in,0,sizeof in);STR(State,"badSave");NUM(Seq,ui.seq);show();CHECK(label("Saved login invalid")>=0);
  advance(800);click("select");CHECK(SENT(Op,"launch"));memset(&in,0,sizeof in);STR(State,"noStorage");NUM(Seq,ui.seq);show();
  CHECK(label("Storage unavailable")>=0);advance(800);click("select");
  page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"DEMO");STR(Token,A);show();CHECK(!snapshot() && !eligible());
  stop("setup");advance(800);
}
// Test-only protocol: one NUL-terminated typed value per manifest key.
static void bridge_reply(void){
  static char data[2048];size_t pos=0;
  memset(&in,0,sizeof in);
  for(int k=MESSAGE_KEY_Op;k<KEYS;k++){
    int type=getchar();if(type==0)continue;
    CHECK(type=='s'||type=='n');char *v=data+pos;int ch;
    do {ch=getchar();CHECK(ch!=EOF && pos<sizeof data);data[pos++]=(char)ch;}while(ch);
    if(type=='n')dict_write_uint32(&in,k,(uint32_t)strtoul(v,NULL,10));
    else dict_write_cstring(&in,k,v);
  }
  if(dict_find(&in,MESSAGE_KEY_Seq))CHECK(number(&in,MESSAGE_KEY_Seq)==number(&out,MESSAGE_KEY_Seq));
  if(SENT(Op,"check") && strcmp(field(&in,MESSAGE_KEY_State),"checkingCart"))
    CHECK(SENT(Ref,field(&in,MESSAGE_KEY_Ref)));
  if(SENT(Token,"recover"))CHECK(number(&out,MESSAGE_KEY_Launch)==number(&in,MESSAGE_KEY_Launch));
  show_packet();
}
static void bridge_retry(bool shared){
  ui.seq=40;open_trip=false;sync_now();send_request(NULL);bridge_reply();
  if(shared){advance(700);click("up");CHECK(SENT(Op,"allowShared"));bridge_reply();}
  CHECK(active("Pears") && !buzzes);
  click("select");CHECK(SENT(Op,"check"));
  advance(700);click("select");CHECK(waiting==2);
  bridge_reply();CHECK(label("Checking cart...")>=0 && !buzzes);
  bridge_reply();CHECK(label("Add not confirmed")>=0 && label("Queue cleared")>=0 && !waiting && !eligible());
  advance(700);down(NULL,"select");paint();up(NULL,"select");
  int before=sends;CHECK(!ui.request);
  click("select");CHECK(sends==before+1 && SENT(Op,"retryCheck"));
  bridge_reply();CHECK(sends==before+1 && eligible() && buzzes==1 && !waiting && !ui.request && getchar()==EOF);
}
static void bridge_wait(const char *mode){
  if(!strcmp(mode,"ordinary")){
    ui.seq=2;bridge_reply();click("select");CHECK(SENT(Op,"approveCart") && SENT(Token,field(&in,MESSAGE_KEY_Token)));
    bridge_reply();bridge_reply();CHECK(SENT(Op,"sync"));bridge_reply();
  }else if(!strcmp(mode,"returning") || !strcmp(mode,"newSave") || !strcmp(mode,"temporary")){
    connection(true);advance(850);CHECK(SENT(Op,"launch"));
    down(NULL,"select");bridge_reply();up(NULL,"select");CHECK(sends==1 && ui.edit && !eligible());
    CHECK(!ui.asking && !ui.permission[0] && menu_rows()==4 && label("Update sign-in?")==-1);
  }else{
    connection(true);advance(850);CHECK(SENT(Op,"launch"));
    down(NULL,"up");bridge_reply();advance(800);up(NULL,"up");CHECK(sends==1 && !ui.request);
    CHECK(label("Update sign-in?")>=0 && label("This saved account")>=0 && label("Add, return and undo")>=0);
    CHECK(label("Now and on future trips")>=0 && label("Shared trips ask again")>=0 && label("Up: allow cart")>=0);
    if(!strcmp(mode,"saved")){
      back(NULL,NULL);paint();CHECK(sends==1 && active("Pear"));
      click("select");CHECK(SENT(Op,"sync") && SENT(Token,"") && !waiting);advance(2200);paint();
      CHECK(label("Loading...")==-1 && active("Pear") && label("Refreshing...")>=0);
      CHECK(label("Market")>=0 && label("4 left")>=0 && label("View only")>=0 && !buzzes);
      bridge_reply();advance(700);back(NULL,NULL);paint();CHECK(active("Update sign-in"));click("select");advance(700);
    }
    click("up");advance(2200);paint();
    CHECK(SENT(Op,"rememberShop") && SENT(Token,field(&in,MESSAGE_KEY_Hint)+1) && SENT(Ref,""));
    CHECK(label("Loading...")==-1 && active("Pear") && label("Checking access...")>=0);
    CHECK(label("Select to add")==-1 && !waiting && !buzzes && !ui.edit);
    int prior=sends;click("select");down(NULL,"select");bridge_reply();up(NULL,"select");CHECK(sends==prior);
  }
  advance(700);paint();CHECK(active("Pear") && label("Select to add")>=0 && !buzzes);
  int before=sends;click("select");advance(2200);paint();
  CHECK(sends==before+1 && SENT(Op,"check") && SENT(Token,field(&in,MESSAGE_KEY_Action)));
  CHECK(label("Loading...")==-1 && active("Lime") && label("Adding Pear")>=0 && waiting==1 && !buzzes);
  // The actual bridge fixture crosses from Bakery to Other while Pear is pending.
  click("down");CHECK(labels[label("Berry")].color==GColorWhite && waiting==1 && sends==before+1);
  pinned_heading("Bakery");heading_before(label("Other"),label("Berry"));
  advance(150);paint();CHECK(active("Berry"));move_key("up");
  CHECK(active("Lime") && sends==before+1);bridge_reply();CHECK(buzzes==1 && eligible() && !waiting);
  click("select");advance(2200);paint();CHECK(active("Berry") && label("Adding Lime")>=0 && label("Loading...")==-1);
  click("select");advance(700);click("select");advance(700);click("select");
  CHECK(waiting==3 && sends==before+2 && buzzes==1 && label("Finishing...")>=0);
  for(int i=2;i>=0;i--){
    CHECK(SENT(Op,"check") && SENT(Token,field(&in,MESSAGE_KEY_Action)) && label("Loading...")==-1);
    CHECK(label("All collected")==-1 && label("Waiting for cart...")>=0);bridge_reply();
    CHECK(waiting==i && buzzes==4-i);
  }
  CHECK(is("done") && eligible() && sends==before+4 && label("All collected")>=0 && getchar()==EOF);
}
static void four_hour_launch(void){
  stop("setup");connection(false);open_trip=true;sync_now();send_request(NULL);CHECK(SENT(Op,"launch"));
  page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"SHOP");STR(Action,A);NUM(Token,14400);show();
  CHECK(active("Pear") && expiry && !strcmp(ui.token,A));
  advance(11*60*1000);paint();CHECK(active("Pear") && expiry && !strcmp(ui.token,A));
  advance((14400-11*60)*1000-1);CHECK(expiry);
  advance(1);CHECK(is("expired") && !ui.token[0] && !waiting && !expiry);
  open_trip=true;sync_now();send_request(NULL);CHECK(SENT(Op,"launch"));
  page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"SHOP");STR(Action,B);NUM(Token,14401);show();
  CHECK(is("invalid") && !ui.token[0] && !expiry);
  stop("setup");advance(800);
}
static void idle_shopping(void){
  stop("setup");connection(true);open_trip=false;start(false);
  advance(59000);CHECK(!sends);
  move_key("down");advance(1000);CHECK(!sends && active("Lime"));
  back(NULL,NULL);paint();advance(61000);CHECK(!sends && ui.menu);
  back(NULL,NULL);paint();
  advance(59000);down(NULL,"up");advance(61000);CHECK(!sends);
  up(NULL,"up");paint();advance(60000);paint();
  CHECK(sends==1 && SENT(Op,"sync") && SENT(Token,"") && SENT(Ref,"trip:00000001"));
  CHECK(active("Pear") && label("Got Pear")<0 && !buzzes && label("Refreshing...")>=0 && label("Select to add")<0);
  down(NULL,"select");
  page("Pear","3","trip\t1\t4\nb00000002\tFruit\tLime\t2" R1 R3 R4,"1/5 here");STR(Hint,"EDIT");STR(Notice,"changed");STR(Action,B);
  show();up(NULL,"select");paint();
  CHECK(sends==1 && !ui.request && active("Pear") && label("Trip updated")<0 && !buzzes);
  advance(60000);CHECK(sends==2 && SENT(Op,"sync") && SENT(Ref,"trip:00000001"));
  connection(false);show();advance(70000);CHECK(sends==2 && !ui.request && !eligible());
  finish_recovery();stop("setup");connection(false);
  connection(true);open_trip=false;advance(800);sync_now();
  page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,A);NUM(Token,61);show();sends=0;
  advance(60000);CHECK(sends==1 && SENT(Op,"sync"));
  page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,B);show();
  advance(1000);paint();CHECK(is("expired") && !ui.token[0]);
  advance(120000);CHECK(sends==1);
  stop("setup");connection(false);
}
static void named_idle_change(void){
  stop("setup");connection(true);open_trip=false;start(false);
  advance(60000);paint();CHECK(SENT(Op,"sync") && SENT(Ref,"trip:00000001"));
  page("Lime","2","trip\t0\t3" NEXT,"2/5 here");STR(Hint,"EDIT");STR(Action,B);STR(Notice,"changed");show();
  CHECK(active("Lime") && label("3 left")>=0 && label("Pear left the list")>=0 && !buzzes && !eligible());
  advance(60000);page("Pear","3","nextstop\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,C);
  STR(Notice,"storeChanged");STR(Route,"yes");STR(Shared,"yes");STR(Store,"Central");show();
  CHECK(label("Now at Central")>=0 && label("Shared")>=0 && !buzzes && !eligible());
  advance(60000);page("Pear","3","newroster\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,D);
  STR(Notice,"membersChanged");STR(Route,"yes");STR(Shared,"yes");STR(Store,"Central");show();
  CHECK(label("Shoppers changed")>=0 && label("Shared")>=0 && !buzzes && !eligible());
  stop("setup");connection(false);
}
static void missing_ack(void){
  open_trip=false;start(false);click("select");
  advance(28999);CHECK(sends==1 && waiting==1 && !buzzes);
  advance(1);paint();CHECK(sends==1 && !waiting && !eligible() && !buzzes && label("Queue stopped")>=0);
  advance(1200);CHECK(sends==2 && SENT(Op,"sync") && SENT(Token,"recover"));
  stop("setup");finish_recovery();
}
static void rejected_pick(void){
  open_trip=false;burst(false);CHECK(sends==1 && waiting==3 && !buzzes);
  page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Notice,"rejected");STR(Action,B);
  show();CHECK(sends==1 && !waiting && !eligible() && !buzzes);
  CHECK(active("Pear") && label("Change rejected")>=0 && label("Queue cleared")>=0 && label("4 left")>=0);
  CHECK(label("Select to add")<0);
  advance(800);paint();CHECK(label("Change rejected")>=0 && label("Select to add")>=0);
  click("select");CHECK(sends==2 && SENT(Op,"check") && SENT(Token,B) && SENT(Ref,"trip:00000001"));
  stop("setup");finish_recovery();
}
static void rejected_keeps_prior_undo(void){
  for(int mode=0;mode<3;mode++) {
    open_trip=false;
    if(mode==1) {
      cart_page(A);move_key("down");click("select");
      CHECK(sends==1 && SENT(Op,"return") && SENT(Ref,"trip-c:00000002"));
      page("Bun","2","trip-c\t1\t3" CART1 CART2 CART3,"Cart 2/3");
      STR(State,"cart");STR(Group,"Bread");
    }else{
      start(false);click("select");first(false);show();CHECK(eligible() && buzzes==1);
      advance(700);click("select");
      if(mode==0) {advance(630);click("select");CHECK(waiting==2);}
      else {back(NULL,NULL);paint();click("select");CHECK(undo_pick.phase==DEFER);}
      CHECK(sends==2 && SENT(Op,"check") && SENT(Ref,"trip:00000002"));
      page("Lime","2","trip\t0\t3" NEXT,"2/5 here");
    }
    STR(Hint,"EDIT");STR(Notice,"rejected");STR(Action,C);STR(Undo,"Pear");show();
    CHECK(eligible() && !strcmp(row(0),"Undo Pear") && !waiting && !ui.request && undo_pick.phase==CLOSED);
    CHECK(active(mode==1?"Bun":"Lime") && label("Change rejected")>=0);
    CHECK(sends==(mode==1?1:2) && buzzes==(mode==1?0:1));
    if(mode==0)CHECK(label("Queue cleared")>=0);
    advance(700);back(NULL,NULL);paint();CHECK(active("Undo Pear"));click("select");
    CHECK(sends==(mode==1?2:3) && SENT(Op,"undo") && SENT(Token,C) && SENT(Ref,""));
    stop("setup");finish_recovery();
  }
}
static void rejected_last_undo(void){
  open_trip=false;advance(800);sync_now();memset(&in,0,sizeof in);NUM(Seq,ui.seq);
  STR(State,"done");STR(Title,"All collected");STR(Store,"Market");STR(Progress,"4/4 here");
  STR(Hint,"EDIT");STR(Action,A);STR(Undo,"Pear");NUM(Token,60);show();sends=buzzes=0;
  back(NULL,NULL);paint();click("select");CHECK(sends==1 && SENT(Op,"undo") && SENT(Token,A));
  NUM(Seq,ui.seq);STR(Notice,"rejected");STR(Action,B);show();
  CHECK(eligible() && label("All collected")>=0 && label("Change rejected")>=0 && sends==1 && !buzzes);
  advance(700);back(NULL,NULL);paint();CHECK(active("Undo Pear"));click("select");
  CHECK(sends==2 && SENT(Op,"undo") && SENT(Token,B));
  stop("setup");finish_recovery();
}
static void invalid_rejection_notices(void){
  for(int fault=0;fault<7;fault++) {
    open_trip=false;start(false);
    if(fault) {click("select");first(false);show();advance(700);}
    click("select");const int sent_count=sends, haptics=buzzes;
    if(fault)page("Lime","2","trip\t0\t3" NEXT,"2/5 here");
    else page("Pear","3","trip\t0\t4" ALL,"1/5 here");
    STR(Hint,"EDIT");STR(Notice,"rejected");STR(Action,C);STR(Undo,"Pear");
    if(fault==1)STR(Undo,"Lime"); // Renames the prior Undo to the refused pick.
    if(fault==2)STR(Notice,"reconciled");
    if(fault==3)STR(Ref,"trip:00000002");
    if(fault==4)NUM(Buzz,1);
    if(fault==5)STR(Action,B);
    if(fault==6)STR(Progress,"3/6 here"); // Valid window, but not the original counts.
    show();CHECK(!eligible() && !waiting && !ui.request && sends==sent_count && buzzes==haptics);
    CHECK(label("Change rejected")<0);
    stop("setup");finish_recovery();
  }
}
static void ordered_refresh_keeps_undo(void){
  stop("setup");connection(true);open_trip=false;start(false);
  click("select");first(false);show();CHECK(eligible() && buzzes==1);
  advance(60000);CHECK(sends==2 && SENT(Op,"sync") && SENT(Ref,"trip:00000002"));
  page("Lime","2","trip\t1\t3\nb00000003\tFruit\tBerry\t1 kg" R2 R4,"2/5 here");
  STR(Hint,"EDIT");STR(Action,C);STR(Undo,"Pear");show();
  CHECK(active("Lime") && focus()==1 && eligible() && buzzes==1 && !update_note);
  back(NULL,NULL);paint();CHECK(active("Undo Pear"));click("select");
  CHECK(sends==3 && SENT(Op,"undo") && SENT(Token,C) && SENT(Ref,""));
  stop("setup");finish_recovery();connection(false);
}
static void store_choice(const char *title,const char *position,const char *mode,const char *action,const char *ref){
  memset(&in,0,sizeof in);NUM(Seq,ui.seq);NUM(Token,500);STR(State,"stores");STR(Hint,"EDIT");
  STR(Store,"Market");STR(Title,title);STR(Progress,position);STR(Route,mode);STR(Action,action);STR(Ref,ref);
}
static void store_picker(void){
  open_trip=false;start(false);STR(Route,"yes");sync_now();NUM(Seq,ui.seq);show();
  move_key("down");back(NULL,NULL);paint();move_key("down");
  CHECK(active("Switch store") && !sends);click("select");
  CHECK(sends==1 && SENT(Op,"stores") && SENT(Token,A) && SENT(Ref,"trip:00000002"));
  // A press that starts before the picker arrives must not switch stores.
  down(NULL,"select");store_choice("Far North Grocery and General Market District","2/3","choose",B,C);show();
  up(NULL,"select");paint();CHECK(sends==1 && label("Select: change Pantry")<0 && label("2/3")>=0);
  advance(700);paint();CHECK(label("Select: change Pantry")>=0);
  move_key("up");CHECK(sends==2 && SENT(Op,"storePrev") && SENT(Token,B) && SENT(Ref,C));
  store_choice("Market","1/3","current",C,D);show();advance(700);click("select");
  CHECK(sends==2 && label("Current store")>=0);
  back(NULL,NULL);paint();CHECK(sends==3 && SENT(Op,"storeBack") && SENT(Token,C) && SENT(Ref,D));
  page("Lime","2","trip\t1\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,D);STR(Route,"yes");show();
  CHECK(active("Lime") && sends==3 && !buzzes);
  back(NULL,NULL);paint();move_key("down");click("select");
  store_choice("Store #19","2/3","choose",A,B);show();advance(700);click("select");
  CHECK(sends==5 && SENT(Op,"switchStore") && SENT(Token,A) && SENT(Ref,B) && label("Updating Pantry...")>=0);
  move_key("down");back(NULL,NULL);paint();CHECK(sends==5);
  memset(&in,0,sizeof in);NUM(Seq,ui.seq);NUM(Token,500);STR(State,"clear");STR(Hint,"EDIT");STR(Action,C);
  STR(Store,"Store #19");STR(Title,"Store clear");STR(Progress,"0/0 here");STR(Route,"yes");STR(Notice,"switched");show();
  CHECK(sends==5 && !waiting && !eligible() && !buzzes && label("Store switched")>=0 && label("Store #19")>=0);
  back(NULL,NULL);paint();move_key("down");CHECK(active("Switch store"));
  stop("setup");finish_recovery();
}
static void store_picker_interruption(void){
  for(int mode=0;mode<3;mode++) {
    open_trip=false;start(false);STR(Route,"yes");sync_now();NUM(Seq,ui.seq);show();
    back(NULL,NULL);paint();move_key("down");click("select");CHECK(sends==1 && SENT(Op,"stores"));
    if(mode==0) {
      store_choice("Store #19","2/3","choose",B,C);back(NULL,NULL);paint();
      CHECK(sends==2 && SENT(Op,"sync") && SENT(Token,""));show();
      CHECK(sends==2 && ui.request && !eligible()); // Late picker reply is inert.
    }else{
      store_choice("Store #19","2/3","choose",B,C);show();advance(700);click("select");
      CHECK(sends==2 && SENT(Op,"switchStore"));
      if(mode==1) {
        memset(&in,0,sizeof in);STR(State,"ready");show();advance(1200);
        CHECK(sends==3 && SENT(Op,"sync") && SENT(Token,"recover") && !eligible());
        page("Pear","3","new-trip\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,D);
        STR(Route,"yes");STR(Notice,"switchUncertain");show();
        CHECK(!ui.request && !eligible() && !buzzes && label("Store rechecked")>=0 && label("Store switched")<0);
      }else{
        page("Pear","3","new-trip\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,D);
        STR(Route,"yes");STR(Notice,"switched");STR(Group,"Fruit");STR(Undo,"Pear");show();
        CHECK(is("invalid") && !ui.token[0] && !eligible() && !buzzes && sends==2);
      }
    }
    stop("setup");finish_recovery();
  }
}
// Replay the actual PKJS dictionaries with the final switch reply withheld
// or the first validation/recovery reads broken. Only the watch knows why
// it sent recover, and it must not treat a fresh view as a switch receipt.
static void bridge_store_recovery(bool missing){
  ui.seq=40;open_trip=false;sync_now();send_request(NULL);bridge_reply();
  back(NULL,NULL);paint();move_key("down");click("select");CHECK(sends==2 && SENT(Op,"stores"));
  bridge_reply();advance(700);click("select");CHECK(sends==3 && SENT(Op,"switchStore"));
  if(missing)advance(30200);
  else {
    bridge_reply();CHECK(!eligible() && !ui.token[0] && lost_count==LOST_SWITCH);
    CHECK(label("Verify store")>=0 && label("Invalid reply")<0 && !snapshot());
    CHECK(label("Check store on phone")>=0 && label("Select: refresh")>=0);
    advance(30000);CHECK(sends==3 && !ui.request);click("select");
  }
  CHECK(sends==4 && SENT(Op,"sync") && SENT(Token,"recover") && !eligible());
  bridge_reply();
  if(!missing) {
    CHECK(!snapshot() && !ui.token[0] && !eligible() && lost_count==LOST_SWITCH);
    CHECK(label("Verify store")>=0 && label("Invalid reply")<0);
    CHECK(label("Check store on phone")>=0 && label("Select: refresh")>=0);
    advance(30000);CHECK(sends==4 && !ui.request);click("select");
    CHECK(sends==5 && SENT(Op,"sync") && SENT(Token,"recover"));bridge_reply();
  }
  CHECK(sends==(missing?4:5) && !ui.request && snapshot() && ui.route && !lost_count && !eligible() && !buzzes);
  CHECK(label("Store rechecked")>=0 && label("Store switched")<0 && label("Store changed")<0 && label("Cart rechecked")<0);
  CHECK(getchar()==EOF);
}
static void bridge_shared_flow(bool legacy,bool refuse){
  ui.seq=40;open_trip=true;sync_now();send_request(NULL);CHECK(SENT(Op,"launch"));bridge_reply();
  if(legacy) {
    CHECK(label("Update sign-in?")>=0 && !ui.edit);
    advance(700);move_key("up");CHECK(sends==2 && SENT(Op,"rememberShop") && SENT(Token,field(&in,MESSAGE_KEY_Hint)+1));
    down(NULL,"up");bridge_reply();advance(800);up(NULL,"up");paint();
    if(refuse){CHECK(sends==2 && is("invalid") && !ui.token[0] && !eligible() && getchar()==EOF);return;}
    CHECK(sends==2 && label("Invalid reply")<0);
  }
  const int base=legacy?1:0;
  CHECK(label("Shared trip")>=0 && label("affect everyone")>=0 && !eligible());
  click("select");CHECK(sends==1+base);
  advance(700);move_key("up");
  CHECK(sends==2+base && SENT(Op,"allowShared") && SENT(Token,field(&in,MESSAGE_KEY_Action)) && !dict_find(&out,MESSAGE_KEY_Ref));
  bridge_reply();
  CHECK(active("Pears") && label("Shared")>=0);
  back(NULL,NULL);paint();click("select");CHECK(sends==3+base && SENT(Op,"review"));bridge_reply();
  advance(700);click("select");CHECK(sends==4+base && SENT(Op,"returnPick"));bridge_reply();
  CHECK(label("Return to shared list?")>=0 && label("Carrots")>=0 && !buzzes);
  advance(700);click("select");CHECK(sends==5+base && SENT(Op,"returnYes"));bridge_reply();
  CHECK(sends==5+base && is("empty") && !waiting && buzzes==1 && !eligible() && label("Returned Carrots")>=0);
  CHECK(getchar()==EOF);
}
static void shared_delayed(bool cancel){
  open_trip=false;start(false);sync_now();NUM(Seq,ui.seq);STR(Shared,"ask");show();
  CHECK(label("Up: allow shared")<0 && label("Back: cancel")>=0);
  advance(700);paint();CHECK(label("Up: allow shared")>=0);
  if(cancel){back(NULL,NULL);paint();}else move_key("up");
  CHECK(sends==1 && SENT(Op,cancel?"sharedBack":"allowShared"));
  advance(1000);paint();
  CHECK(label("Checking access...")>=0 && label("Back: cancel")<0 && label("Up: allow shared")<0);
  back(NULL,NULL);paint();move_key("up");CHECK(sends==1 && ui.request);
  if(cancel){
    memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"setup");show();CHECK(is("setup") && !ui.token[0]);
  }else{
    page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,B);STR(Shared,"yes");show();
    CHECK(active("Pear") && label("Shared")>=0 && !ui.request);
  }
  CHECK(sends==1 && !buzzes);
  stop("setup");finish_recovery();
}
static void shared_consent_and_return(void){
  open_trip=false;start(false);sync_now();NUM(Seq,ui.seq);STR(Shared,"ask");
  down(NULL,"up");show();up(NULL,"up");paint();
  CHECK(!sends && label("Shared trip")>=0 && label("Up: allow shared")<0);
  advance(700);click("select");CHECK(!sends);
  move_key("up");CHECK(sends==1 && SENT(Op,"allowShared") && SENT(Token,A) && SENT(Ref,""));
  page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,B);STR(Shared,"yes");show();
  CHECK(active("Pear") && label("Shared")>=0);
  back(NULL,NULL);paint();click("select");CHECK(sends==2 && SENT(Op,"review"));
  page("Pear","3","trip-c\t0\t3" CART1 CART2 CART3,"Cart 1/3");
  STR(State,"cart");STR(Group,"Fruit");STR(Hint,"EDIT");STR(Action,C);STR(Shared,"yes");show();
  advance(700);click("select");CHECK(sends==3 && SENT(Op,"returnPick") && SENT(Ref,"trip-c:00000001"));
  for(int cancel=1;cancel>=0;cancel--) {
    memset(&in,0,sizeof in);NUM(Seq,ui.seq);NUM(Token,60);STR(State,"returnConfirm");STR(Hint,"EDIT");
    STR(Shared,"yes");STR(Action,D);STR(Ref,"trip-c:00000001");STR(Title,"Pear");STR(Store,"Market");STR(Qty,"3");
    down(NULL,"select");show();up(NULL,"select");paint();click("select");
    CHECK(sends==(cancel?3:5) && label("Return to shared list?")>=0 && label("Pear")>=0 && !buzzes);
    if(cancel){
      back(NULL,NULL);paint();CHECK(sends==4 && SENT(Op,"returnBack") && SENT(Token,D) && SENT(Ref,"trip-c:00000001"));
      page("Pear","3","trip-c\t0\t3" CART1 CART2 CART3,"Cart 1/3");
      STR(State,"cart");STR(Group,"Fruit");STR(Hint,"EDIT");STR(Action,C);STR(Shared,"yes");show();
      advance(700);click("select");CHECK(sends==5 && SENT(Op,"returnPick"));
    }
  }
  advance(700);move_key("down");click("select");
  CHECK(sends==6 && SENT(Op,"returnYes") && SENT(Token,D) && SENT(Ref,"trip-c:00000001"));
  advance(700);click("select");CHECK(sends==6 && waiting==1);
  page("Bun","2","trip-c\t0\t2" CART2 CART3,"Cart 1/2");
  STR(State,"cart");STR(Group,"Bread");STR(Hint,"EDIT");STR(Action,B);STR(Shared,"yes");
  STR(Ref,"trip-c:00000001");NUM(Buzz,1);show();CHECK(!waiting && active("Bun") && buzzes==1);
  stop("setup");finish_recovery();
}
static void shared_return_label(void){
  open_trip=false;start(false);sync_now();page("Pear","3","trip-c\t0\t3" CART1 CART2 CART3,"Cart 1/3");
  STR(State,"cart");STR(Hint,"EDIT");STR(Action,A);STR(Shared,"yes");show();
  advance(700);paint();CHECK(label("Select: review return")>=0);click("select");CHECK(SENT(Op,"returnPick"));
  memset(&in,0,sizeof in);NUM(Seq,ui.seq);NUM(Token,60);STR(State,"returnConfirm");STR(Hint,"EDIT");
  STR(Shared,"yes");STR(Action,B);STR(Ref,"trip-c:00000001");STR(Title,"Pear");STR(Store,"Market");STR(Qty,"3");show();
  CHECK(label("Return to shared list?")>=0 && label("Back: cancel")>=0 && label("Select: return")<0);
  advance(550);down(NULL,"select");paint();CHECK(label("Select: return")>=0);
  up(NULL,"select");paint();CHECK(sends==1 && label("Return to shared list?")>=0);
  click("select");CHECK(sends==2 && SENT(Op,"returnYes") && SENT(Ref,"trip-c:00000001"));
  stop("setup");finish_recovery();
}
static void clear_route(const char *route,const char *action){
  memset(&in,0,sizeof in);NUM(Seq,ui.seq);NUM(Token,500);STR(State,"clear");STR(Hint,"EDIT");STR(Action,action);
  STR(Store,"Market");STR(Title,"Store clear");STR(Progress,"1/1 here");STR(Route,route);
  if(!strcmp(route,"direct"))STR(Group,"North Market");
}
static void store_clear_layout(void){
  for(int mode=0;mode<4;mode++) {
    open_trip=false;start(false);sync_now();clear_route(mode<2?"direct":mode==2?"pick":"yes",A);
    if(mode==1)STR(Shared,"yes");
    if(mode==3)in.v[MESSAGE_KEY_Route]=(Tuple){0};
    show();
    int title=label("Store clear"),store=label("Market"),left=label("0 left"),other=label("Other items remain");
    CHECK(title>=0 && store>=0 && left>=0 && other>=0 && stroke_count(GColorGreen)>=5);
    CHECK(labels[title].color==GColorWhite && labels[title].bg==GColorBlack);
    CHECK(labels[store].rect.y==labels[left].rect.y && labels[left].rect.y<labels[title].rect.y);
    check_above(title);
    if(mode<2){
      int prefix=label(mode?"Switch everyone to":"Switch to"),dest=label("North Market");
      CHECK(prefix>=0 && dest>=0 && labels[other].rect.y<labels[prefix].rect.y);
      CHECK(labels[prefix].color==GColorYellow && labels[dest].rect.y==labels[prefix].rect.y+labels[prefix].rect.h);
      CHECK(labels[dest].rect.y+labels[dest].rect.h<=188 && !strcmp(labels[dest].font,FONT_KEY_GOTHIC_24_BOLD));
    }else {
      CHECK(label("North Market")<0 && label("Switch to")<0 && label("Switch everyone to")<0);
      CHECK(label(mode==2?"Choose a store first":"Check phone")>=0);
    }
    advance(700);paint();CHECK(label(mode<2?"Select: switch store":mode==2?"Select: choose store":"Select: refresh")>=0);
    click("select");CHECK(sends==1 && SENT(Op,mode<2?"switchNext":mode==2?"stores":"sync"));
    CHECK(!stroke_count(GColorGreen));
    stop("setup");finish_recovery();
  }
  advance(800);
}
static void store_clear_shortcut(void){
  for(int direct=0;direct<2;direct++) {
    open_trip=false;start(false);sync_now();clear_route(direct?"direct":"pick",A);
    down(NULL,"select");show();up(NULL,"select");paint();CHECK(!sends);
    CHECK(label(direct?"Select: switch store":"Select: choose store")<0);
    if(direct)CHECK(label("North Market")>=0);
    advance(700);paint();CHECK(label(direct?"Select: switch store":"Select: choose store")>=0);click("select");
    CHECK(sends==1 && SENT(Op,direct?"switchNext":"stores") && SENT(Token,A) && SENT(Ref,""));
    click("select");CHECK(sends==1);
    if(direct) {
      advance(30200);CHECK(sends==2 && SENT(Op,"sync") && SENT(Token,"recover") && !dict_find(&out,MESSAGE_KEY_Ref));
      CHECK(number(&out,MESSAGE_KEY_Launch)==launch_tag && launch_tag);
      clear_route("direct",B);STR(Notice,"reconciled");show();CHECK(label("Store rechecked")>=0 && !buzzes);
      advance(700);click("select");CHECK(sends==2); // No shortcut behind a recovery banner.
    }else{
      store_choice("North Market","2/3","choose",B,C);show();click("select");CHECK(sends==1);
      back(NULL,NULL);paint();CHECK(sends==2 && SENT(Op,"storeBack") && SENT(Ref,C));
      clear_route("pick",D);show();CHECK(!buzzes && label("Select: choose store")<0);
      advance(700);paint();CHECK(label("Select: choose store")>=0);
    }
    stop("setup");finish_recovery();
  }
}
static void store_clear_waits_for_paint(bool direct,bool receipt,bool hold){
  open_trip=false;start(false);
  if(receipt){
    sync_now();page("Pear","3","trip\t0\t1" R1,"0/1 here");STR(Hint,"EDIT");STR(Action,A);STR(Route,"yes");show();
    click("select");CHECK(sends==1 && SENT(Op,"check"));
    clear_route(direct?"direct":"pick",B);ack(B,"Pear","trip:00000001",false);show();
    CHECK(eligible() && buzzes==1 && label("Got Pear")>=0);
  }else{
    sync_now();clear_route(direct?"direct":"pick",B);STR(Notice,"changed");show();
    CHECK(!buzzes && label("Trip updated")>=0);
  }
  const char *hint=direct?"Select: switch store":"Select: choose store";
  CHECK(label(hint)<0);
  // Timers can expire without the dirty layer having painted the new hint.
  advance(4500);CHECK(!update_note && !confirmation[0] && label(hint)<0);
  int before=sends;
  if(hold){
    CHECK(receipt && eligible());paint();down(NULL,"select");advance(HOLD_MS+1);up(NULL,"select");
    CHECK(sends==before && eligible());
    back(NULL,NULL);paint();CHECK(active("Undo Pear"));click("select");
    CHECK(sends==before+1 && SENT(Op,"undo") && SENT(Token,B) && SENT(Ref,""));
  }else{
    down(NULL,"select");advance(70);up(NULL,"select");CHECK(label(hint)<0 && sends==before);
    down(NULL,"select");paint();CHECK(label(hint)>=0);up(NULL,"select");CHECK(sends==before);
    advance(700);click("select");
    CHECK(sends==before+1 && SENT(Op,direct?"switchNext":"stores") && SENT(Token,B) && SENT(Ref,""));
  }
  stop("setup");finish_recovery();
}
static void done_page(bool edit,const char *progress){
  memset(&in,0,sizeof in);NUM(Seq,ui.seq);NUM(Token,500);STR(State,"done");
  STR(Title,"All collected");STR(Store,"Market");STR(Progress,progress);
  if(edit)STR(Hint,"EDIT");
}
static void collected_layout(void){
  bool was_linked=linked;open_trip=false;linked=false;
  start(false);sync_now();page("Pear","3","trip\t0\t1" R1,"0/1 here");STR(Hint,"EDIT");STR(Action,A);show();
  click("select");CHECK(!stroke_count(GColorGreen) && sends==1 && SENT(Op,"check"));
  done_page(true,"1/1 here");ack(B,"Pear","trip:00000001",false);show();
  int title=label("All collected"),finish=label("Finish on phone");
  CHECK(title>=0 && finish>=0 && label("0 left")>=0 && stroke_count(GColorGreen)>=5);
  CHECK(labels[title].color==GColorWhite && labels[title].bg==GColorBlack && labels[finish].color==GColorCyan);
  check_above(title);
  CHECK(label("Got Pear")>=0 && label("Select: view cart")<0 && buzzes==1);
  advance(3000);paint();int action=label("Select: view cart");
  CHECK(action>=0 && labels[action].bg==GColorCyan && labels[action].color==GColorBlack);
  CHECK(label("Back: menu (Undo)")>=0 && eligible());
  click("select");CHECK(sends==2 && SENT(Op,"review") && !stroke_count(GColorGreen));
  stop("setup");finish_recovery();advance(800);linked=was_linked;
}
static void fresh_review_shortcut(void){
  open_trip=false;linked=false;
  start(false);sync_now();page("Pear","3","trip\t0\t1" R1,"0/1 here");STR(Hint,"EDIT");STR(Action,A);show();
  click("select");CHECK(sends==1 && SENT(Op,"check") && label("All collected")<0);
  down(NULL,"select");done_page(true,"1/1 here");ack(B,"Pear","trip:00000001",false);show();
  advance(800);up(NULL,"select");paint();CHECK(sends==1 && label("Select: view cart")<0 && buzzes==1);
  advance(2000);down(NULL,"select");paint();up(NULL,"select");
  CHECK(sends==1 && label("Select: view cart")>=0 && label("Finish on phone")>=0);
  down(NULL,"select");advance(HOLD_MS);up(NULL,"select");paint();CHECK(sends==1 && eligible());
  click("select");CHECK(sends==2 && SENT(Op,"review") && SENT(Ref,""));
  down(NULL,"select");
  page("Pear","3","trip-c\t0\t3" CART1 CART2 CART3,"Cart 1/3");STR(State,"cart");STR(Hint,"EDIT");STR(Action,C);show();
  advance(700);up(NULL,"select");paint();CHECK(sends==2 && active("Pear") && buzzes==1);
  click("select");CHECK(sends==3 && SENT(Op,"return") && SENT(Ref,"trip-c:00000001"));
  stop("setup");finish_recovery();advance(700);
  sync_now();done_page(true,"1/1 here");show();CHECK(!ui.token[0]);
  click("select");CHECK(sends==4 && SENT(Op,"review") && SENT(Token,""));
  stop("setup");advance(700);sync_now();done_page(false,"1/1 here");show();
  CHECK(label("Select: view cart")<0);click("select");CHECK(sends==5 && SENT(Op,"sync"));
  done_page(true,"0/1 here");show();CHECK(label("All collected")<0 && is("invalid"));
  stop("setup");advance(700);
}
static void route_menu_does_not_retarget_refresh(void){
  open_trip=false;start(false);STR(Route,"yes");sync_now();NUM(Seq,ui.seq);show();
  click("select");back(NULL,NULL);paint();move_key("down");move_key("down");
  CHECK(active("Refresh") && label("Switch store")<0 && waiting==1);
  first(false);STR(Route,"yes");show();CHECK(!waiting && active("Refresh") && label("Switch store")<0);
  click("select");CHECK(sends==2 && SENT(Op,"sync") && SENT(Token,""));
  stop("setup");finish_recovery();
}
int main(int argc,char **argv){
  if(argc==2 && !strcmp(argv[1],"--cart-action-stripe")){cart_action_stripe();return 0;}
  if(argc==2 && !strcmp(argv[1],"--uncertainty-icons")){uncertainty_icons();return 0;}
  if(argc==2 && !strcmp(argv[1],"--collected-layout")){collected_layout();return 0;}
  if(argc==2 && !strcmp(argv[1],"--store-clear-layout")){store_clear_layout();return 0;}
  if(argc==2 && !strcmp(argv[1],"--detail-fragment-type")){detail_fragment_type();return 0;}
  if(argc==2 && !strcmp(argv[1],"--cached-detail-type")){cached_detail_type();return 0;}
  if(argc==2 && !strcmp(argv[1],"--stale-launch-during-checking-cart")){stale_launch_during_checking_cart();return 0;}
  if(argc==2 && !strcmp(argv[1],"--fallback-refresh-packets")){fallback_refresh_packets();return 0;}
  if(argc==2 && !strcmp(argv[1],"--launch-recovery")){launch_recovery();return 0;}
  if(argc==2 && !strcmp(argv[1],"--queued-recovery-notice")){queued_recovery_notice();return 0;}
  if(argc==3 && !strcmp(argv[1],"--bridge-retry")){bridge_retry(!strcmp(argv[2],"shared"));return 0;}
  if(argc==2 && !strcmp(argv[1],"--retry-offer")){check_retry_offer();return 0;}
  if(argc==2 && !strcmp(argv[1],"--shared-heading")){shared_heading_motion();return 0;}
  if(argc==2 && !strcmp(argv[1],"--article-offline")){offline_article();return 0;}
  if(argc==2 && !strcmp(argv[1],"--article-view-pending")){read_only_article_during_refresh();return 0;}
  if(argc==2 && !strcmp(argv[1],"--long-store")){long_store_header();return 0;}
  if(argc==2 && !strcmp(argv[1],"--fresh-review")){fresh_review_shortcut();return 0;}
  if(argc==2 && !strcmp(argv[1],"--article-pages")){paged_article();return 0;}
  if(argc==2 && !strcmp(argv[1],"--article-cache")){cached_article();return 0;}
  if(argc==2 && !strcmp(argv[1],"--cart-detour")){cart_detour_anchor();return 0;}
  if(argc==2 && !strcmp(argv[1],"--peer-notices")){named_idle_change();return 0;}
  if(argc==2 && !strcmp(argv[1],"--queue-feedback")){delayed_queue_feedback();return 0;}
  if(argc==2 && !strcmp(argv[1],"--guarded-footer")){guarded_footer();return 0;}
  if(argc==2 && !strcmp(argv[1],"--cart-header")){open_trip=false;cart_movement();return 0;}
  if(argc==2 && !strcmp(argv[1],"--left")){shopping_counts_rows();puts("Confirmed remaining rows passed");return 0;}
  if(argc==3 && !strcmp(argv[1],"--bridge")){bridge_wait(argv[2]);return 0;}
  if(argc==3 && !strcmp(argv[1],"--bridge-store-recovery")){bridge_store_recovery(!strcmp(argv[2],"lost"));return 0;}
  if(argc==2 && !strcmp(argv[1],"--bridge-shared-flow")){bridge_shared_flow(false,false);return 0;}
  if(argc==2 && !strcmp(argv[1],"--bridge-legacy-shared")){bridge_shared_flow(true,false);return 0;}
  if(argc==2 && !strcmp(argv[1],"--bridge-legacy-refusal")){bridge_shared_flow(true,true);return 0;}
  if(argc==3 && !strcmp(argv[1],"--shared-delayed")){shared_delayed(!strcmp(argv[2],"cancel"));return 0;}
  if(argc==2 && !strcmp(argv[1],"--shared-return-label")){shared_return_label();return 0;}
  if(argc==4 && !strcmp(argv[1],"--clear-feedback")){
    store_clear_waits_for_paint(!strcmp(argv[2],"direct"),strcmp(argv[3],"note")!=0,!strcmp(argv[3],"undo"));return 0;
  }
  if(argc==2 && !strcmp(argv[1],"--idle")){idle_shopping();return 0;}
  if(argc==2 && !strcmp(argv[1],"--missing-ack")){missing_ack();return 0;}
  if(argc==2 && !strcmp(argv[1],"--rejected")){rejected_pick();return 0;}
  if(argc==2 && !strcmp(argv[1],"--rejected-prior")){rejected_keeps_prior_undo();return 0;}
  if(argc==2 && !strcmp(argv[1],"--rejected-last")){rejected_last_undo();return 0;}
  if(argc==2 && !strcmp(argv[1],"--stores")){store_picker();return 0;}
  if(argc==2 && !strcmp(argv[1],"--store-interruption")){store_picker_interruption();return 0;}
  if(argc==2 && !strcmp(argv[1],"--route-menu")){route_menu_does_not_retarget_refresh();return 0;}
  if(argc==2 && !strcmp(argv[1],"--shared")){shared_consent_and_return();return 0;}
  if(argc==2 && !strcmp(argv[1],"--clear-shortcut")){store_clear_shortcut();return 0;}
  saved_launch();
  if(argc==2 && !strcmp(argv[1],"--legacy-upgrade"))return 0;
  if(argc==2 && !strcmp(argv[1],"--juice-cheese")){juice_cheese();puts("Juice/cheese grouping passed");return 0;}
  if(argc==2 && !strcmp(argv[1],"--sticky")){sticky_movement();puts("Sticky scrolling passed");return 0;}
  if(argc==2 && !strcmp(argv[1],"--glide-contrast")){glide_contrast();puts("Glide contrast passed");return 0;}
  if(argc==2 && !strcmp(argv[1],"--scroll-contrast")){scroll_contrast();puts("Scroll contrast passed");return 0;}
  if(argc==2 && !strcmp(argv[1],"--cross-heading-glide")){cross_heading_glide();puts("Cross-heading glide passed");return 0;}
  if(argc==2 && !strcmp(argv[1],"--cross-aisle-scroll")){cross_aisle_scroll();puts("Cross-aisle scroll passed");return 0;}
  if(argc==2 && !strcmp(argv[1],"--same-aisle-mixed-edges")){same_aisle_mixed_edges();puts("Same-aisle mixed edges passed");return 0;}
  if(argc==2 && !strcmp(argv[1],"--cache-motion")){cache_motion();puts("Cache seam motion passed");return 0;}
  if(argc==2 && !strcmp(argv[1],"--page-reversal")){page_reversal();puts("Cache seam reversal passed (shopping and cart)");return 0;}
  if(argc==2 && !strcmp(argv[1],"--quick-motion")){quick_motion();puts("Quick presses, reversal and short lists passed");return 0;}
  if(argc==2 && !strcmp(argv[1],"--pending-motion")){pending_motion_reply();puts("Pending reply during motion passed");return 0;}
  if(argc==2 && !strcmp(argv[1],"--cross-group")){moving_list();puts("Cross-group navigation passed");return 0;}
  if(argc==2 && !strcmp(argv[1],"--roomy")){compact_text();puts("Compact labels passed");return 0;}
  four_hour_launch();
  view_wait_expiry();
  remember_boundary();
  approval_boundary();
  same_menu();
  menu_actions();
  menu_drain();
  menu_guard();
  menu_interleavings();
  recovery_notices();
  recovery_warning();
  late_drop();
  lost_refresh();
  link_recovery();
  sync_faults();
  lost_queue();
  resynced();
  locked_shopping();
  normal_shopping();
  last_pick();
  duplicate_picks();
  undo_failures();
  inflight_undo();
  paused_tail();
  cancel_tail();
  cart_burst();
  cart_returns();
  cart_detour_anchor();
  cached_article();
  paged_article();
  offline_article();
  read_only_article_during_refresh();
  cart_action_stripe();
  cached_detail_type();
  detail_fragment_type();
  cart_movement();advance(700);
  moving_list();
  sticky_movement();
  shared_heading_motion();
  glide_contrast();scroll_contrast();
  cross_heading_glide();cross_aisle_scroll();
  same_aisle_mixed_edges();
  cache_motion();
  page_reversal();
  quick_motion();pending_motion_reply();
  unseen_during_scroll();
  consent_prompt();
  large_trip();
  full_and_held();
  skip_pending(false);skip_pending(true);advance(650);
  hidden_join();
  mixed_trip();
  juice_cheese();
  compact_text();
  consistent_rows();
  rejected_pick();
  rejected_keeps_prior_undo();
  rejected_last_undo();
  invalid_rejection_notices();
  ordered_refresh_keeps_undo();
  store_picker();
  store_picker_interruption();
  route_menu_does_not_retarget_refresh();
  shared_consent_and_return();
  shared_delayed(false);shared_delayed(true);shared_return_label();
  store_clear_shortcut();
  store_clear_layout();
  fresh_review_shortcut();
  collected_layout();
  for(int d=0;d<2;d++){
    for(int r=0;r<2;r++)store_clear_waits_for_paint(d,r,false);
    store_clear_waits_for_paint(d,true,true);
  }
  missing_ack();
  idle_shopping();
  named_idle_change();
  shopping_counts_rows();advance(800);
  long_store_header();
  guarded_footer();
  delayed_queue_feedback();advance(800);
  check_retry_offer();
  queued_recovery_notice();
  fallback_refresh_packets();
  stale_launch_during_checking_cart();
  uncertainty_icons();
  sync_now();page("Pear","3","trip\t0\t4" ALL,"1/5 here");show();
  CHECK(active("Pear") && label("3")>=0 && label("Lime")>=0 && label("Berry")>=0 && label("Bun")==-1);
  CHECK(label("Market")>=0 && label("Fruit")>=0 && label("4 left")>=0 && label("View only")>=0);
  sends=0;move_key("down");CHECK(!sends && active("Lime") && label("Pear")>=0 && label("Bun")==-1);
  move_key("down");CHECK(!sends && !ui.request);
  CHECK(active("Berry") && label("Pear")>=0 && label("Lime")>label("Pear") && label("Berry")>label("Lime"));
  CHECK(label("1 kg")>=0 && label("Bun")==-1);click("select");CHECK(SENT(Op,"sync"));
  start(false);click("select");
  CHECK(sends==1 && SENT(Op,"check") && SENT(Token,A) && SENT(Ref,"trip:00000001"));
  CHECK(active("Lime") && label("Berry")>=0 && label("4 left")>=0 && !buzzes);
  CHECK(label("Pear")==-1 && label("Bun")>label("Berry"));
  pinned_heading("Fruit");heading_before(label("Bread"),label("Bun"));
  CHECK(label("Adding Pear")>=0 && paper[195]==GColorDarkGray && label("1 pending")>=0);
  advance(95);click("select");CHECK(active("Lime") && sends==1);
  advance(165);click("select");CHECK(active("Lime") && sends==1);
  advance(230);click("select");CHECK(active("Lime") && sends==1); // no quiet gap yet
  advance(630);click("select");CHECK(active("Berry") && sends==1 && label("2 pending")>=0);
  CHECK(label("Lime")==-1 && label("Pear")==-1 && label("Bun")>label("Berry"));
  advance(630);click("select");CHECK(active("Bun") && label("Bread")>=0 && label("Fruit")==-1);
  CHECK(label("Queued Berry")>=0 && label("3 pending - wait")>=0 && sends==1);
  advance(630);click("select");click("up");click("down");back(NULL,NULL);paint();
  CHECK(active("Undo Berry"));back(NULL,NULL);paint();
  CHECK(active("Bun") && label("3 pending - wait")>=0 && sends==1 && !buzzes);
  first(false);show();
  CHECK(sends==2 && SENT(Token,B) && SENT(Ref,"trip:00000002") && label("Queued Berry")>=0 && buzzes==1);
  CHECK(active("Bun") && paper[195]==GColorYellow && label("3 left")>=0);
  show();CHECK(sends==2 && buzzes==1);
  page("Berry","1 kg","trip\t0\t2" LAST,"3/5 here");ack(C,"Lime","trip:00000002",false);show();
  CHECK(sends==3 && SENT(Token,C) && SENT(Ref,"trip:00000003") && label("Adding Berry")>=0 && buzzes==2);
  page("Bun","","trip\t0\t1" R4,"4/5 here");STR(Group,"Bread");ack(D,"Berry","trip:00000003",false);show();
  CHECK(sends==3 && !ui.request && active("Bun") && label("1 left")>=0 && buzzes==3);
  CHECK(label("Got Berry")>=0 && paper[195]==GColorGreen && eligible());
  back(NULL,NULL);paint();CHECK(active("Undo Berry"));click("select");CHECK(SENT(Op,"undo") && SENT(Token,D));
  for(int fault=0;fault<20;fault++) {
    burst(false);CHECK(sends==1 && active("Bun"));first(false);
    switch(fault){
      case 0:STR(Ref,"other:00000001");break;
      case 1:STR(Undo,"Lime");break;
      case 2:NUM(Buzz,0);break;
      case 3:STR(Action,A);break;
      case 4:STR(Action,"bad");break;
      case 5:STR(Progress,"1/5 here");break;
      case 6:STR(Rows,"other\t0\t3" NEXT);break;
      case 7:STR(Rows,"trip\t0\t3\nb00000009\tFruit\tLime\t2" R3 R4);break;
      case 8:STR(Rows,"trip\t0\t3\nb00000002\tFruit\tLime\t2\nc00000009\tFruit\tBerry\t1 kg" R4);break;
      case 9:STR(Rows,"trip\t0\t3" NEXT "\nbdeadbeef\tBad\tExtra\t");break;
      case 10:STR(Rows,"trip\t0\t3" R1 R3 R4);break;
      case 11:STR(State,"done");break;
      case 12:STR(State,"unknown");break;
      case 13:STR(Hint,"DEMO");STR(Token,B);break;
      case 14:NUM(Token,0);break;
      case 15:STR(Store,"Other");break;
      case 16:STR(State,"");break;
      case 17:STR(Rows,"trip\t0\t3\nb00000002\tFruit\tLime\t2\nc00000003\tFruit\tChanged\t1 kg" R4);break;
      case 18:STR(Rows,"trip\t0\t3\nb00000002\tFruit\tLime\t2\nc00000003\tFruit\tBerry\t1 kg\nb00000001\tBread\tBun\t");break;
      case 19:STR(Rows,"trip\t0\t3\nb00000002\tFruit\tLime\t2\nc00000003\tFruit\tBerry\t1 kg\nb00000003\tBread\tBun\t");break;
    }
    show();CHECK(!buzzes && !ui.request && !eligible() && sends==1 && label("Queue stopped")>=0);
    CHECK(label("Pear")>=0 && label("Lime")>=0 && label("Berry")>=0 && paper[1]==GColorRed);
    first(false);show();CHECK(sends==1 && !buzzes);
    advance(630);click("select");CHECK(sends==2 && SENT(Op,"sync") && SENT(Ref,""));
  }
  for(int fault=0;fault<10;fault++) {
    burst(true);CHECK(active("Bun") && sends==1 && SENT(Ref,"trip:00000001"));
    first(true);show();CHECK(buzzes==1 && sends==2 && SENT(Token,B) && active("Bun"));
    memset(&in,0,sizeof in);
    switch(fault){
      case 0:STR(State,"sample");show();break;
      case 1:STR(State,"ready");show();break;
      case 2:STR(State,"expired");show();break;
      case 3:STR(State,"setup");show();break;
      case 4:STR(State,"confirmEdit");STR(Token,A);STR(Hint,"12345678");show();break;
      case 5:connection(false);connection(true);break;
      case 6:dropped(1,NULL);break;
      case 7:out_failed(&out,1,NULL);break;
      case 8:advance(29000);break;
      case 9:STR(State,"unknown");NUM(Seq,ui.seq);show();break;
    }
    paint();CHECK(!ui.request && !eligible() && sends==2 && label("Queue stopped")>=0);
    CHECK(label("Pear")==-1 && label("Lime")>=0 && label("Berry")>=0);
    STR(State,"ready");show();advance(1000);CHECK(sends==2 && !ui.request && buzzes==1);
    // Reconciliation anchors the highlighted Bun, not a pending write target.
    bool recover=fault==1 || fault>=5;
    CHECK((lost_count!=0)==recover);
    click("select");
    CHECK(sends==3 && SENT(Op,"sync") && SENT(Ref,recover?"trip:00000004":""));
    CHECK(SENT(Token,recover?"recover":""));
    if(recover){memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"setup");show();}
  }
  start(true);click("select");advance(630);
  down(NULL,"select");advance(850);up(NULL,"select");paint();
  CHECK(label("Back: list")>=0 && label("Lime")>=0 && sends==1);
  back(NULL,NULL);paint();CHECK(active("Lime") && label("Adding Pear")>=0);
  advance(700);down(NULL,"select");first(true);show();advance(800);up(NULL,"select");paint();
  CHECK(active("Lime") && sends==1 && !ui.request && eligible());
  sync_now();down(NULL,"select");page("Berry","1 kg","trip\t1\t3" NEXT,"2/5 here");
  STR(Hint,"EDIT");STR(Action,C);show();up(NULL,"select");paint();
  CHECK(sends==1 && !ui.request && active("Berry"));
  sync_now();page("Lime","2","trip\t0\t3" NEXT,"2/5 here");STR(Hint,"EDIT");STR(Action,D);
  NUM(Launch,launch_tag);
  receive(&in,NULL);down(NULL,"select");paint();up(NULL,"select");
  CHECK(sends==1 && !ui.request && active("Lime"));
  click("select");CHECK(sends==2 && SENT(Op,"check") && SENT(Token,D));
  stop("lost");advance(900);paint();click("select");buzzes=0;
  page("Bun","","trip\t0\t1" R4,"4/5 here");STR(Group,"Bread");STR(Hint,"EDIT");STR(Action,A);show();
  advance(630);click("select");CHECK(label("Finishing...")>=0 && label("Adding Bun")>=0);
  CHECK(label("1 left")>=0 && label("All collected")==-1 && !buzzes);
  advance(630);click("select");CHECK(label("1 pending")>=0 && SENT(Ref,"trip:00000004"));
  memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"done");STR(Store,"Market");STR(Progress,"5/5 here");
  STR(Title,"All collected");NUM(Token,400);ack(B,"Bun","trip:00000004",false);show();
  CHECK(label("All collected")>=0 && paper[210]==GColorGreen && label("Got Bun")>=0 && buzzes==1);
  advance(3000);paint();CHECK(label("Got Bun")==-1 && eligible());
  down(NULL,"select");advance(800);up(NULL,"select");paint();
  CHECK(sends && SENT(Op,"check") && label("All collected")>=0);
  back(NULL,NULL);paint();CHECK(active("Undo Bun"));click("select");
  CHECK(SENT(Op,"undo") && SENT(Token,B) && SENT(Ref,"") && label("Bun")>=0);
  for(int fault=0;fault<6;fault++) {
    start(false);click("select");first(false);
    switch(fault){
      case 0:STR(Rows,"other\t0\t3" NEXT);break;
      case 1:STR(Rows,"trip\t0\t3\nb00000002\tFruit\tLime\t2" R3 "\nb0000000?\tBread\tBun\t");break;
      case 2:STR(Rows,"trip\t0\t3" NEXT "\n");break;
      case 3:STR(Rows,"trip\t0\t3" NEXT "\0extra");in.v[MESSAGE_KEY_Rows].length+=6;break;
      case 4:STR(Title,"Lime\0not Lime");in.v[MESSAGE_KEY_Title].length+=9;break;
      case 5:STR(Rows,"trip\t0\t3" NEXT);STR(Group,"Other");break;
    }
    show();CHECK(!buzzes && !eligible() && sends==1 && label("Queue stopped")>=0);
    advance(630);click("select");CHECK(SENT(Op,"sync"));
  }
  page(LONG,AMOUNT,"trip\t0\t1\nb00000002\tBread\t" LONG "\t" AMOUNT,"4/5 here");STR(Group,"Bread");show();
  CHECK(active(LONG) && label(AMOUNT)>=0 && paper[91]==GColorWhite && paper[92]==GColorBlack);
  int name=label(LONG), amount=label(AMOUNT);
  CHECK(labels[name].align==GTextAlignmentLeft && labels[name].rect.x==14 && labels[name].rect.h>=40);
  CHECK(labels[amount].align==GTextAlignmentRight && labels[amount].rect.h>=40);
  CHECK(labels[name].rect.x+labels[name].rect.w<=labels[amount].rect.x);
  CHECK(labels[amount].rect.y+labels[amount].rect.h<=92);
  puts("Aisle callbacks passed");
}
