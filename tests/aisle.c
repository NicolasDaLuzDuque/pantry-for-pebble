#define main pebble_main
#include "../src/c/main.c"
#undef main
#define CHECK(x) do { if (!(x)) {fprintf(stderr,"FAIL %d: %s\n",__LINE__,#x);exit(1);} } while(0)
#define STR(k,s) dict_write_cstring(&in,MESSAGE_KEY_##k,s)
#define NUM(k,n) dict_write_uint32(&in,MESSAGE_KEY_##k,n)
#define SENT(k,s) (!strcmp(field(&out,MESSAGE_KEY_##k),s))
static DictionaryIterator in;
static void paint(void){nlabels=0;draw(NULL,NULL);}
static int label(const char *s){for(int i=0;i<nlabels;i++)if(!strcmp(labels[i].text,s))return i;return -1;}
static bool active(const char *s){int i=label(s);return i>=0 && labels[i].bg==GColorWhite && labels[i].color==GColorBlack;}
static void click(char *key){down(NULL,key);advance(70);up(NULL,key);paint();}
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
static void show(void){receive(&in,NULL);paint();}
#define A "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
#define B "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
#define C "cccccccccccccccccccccccccccccccc"
#define D "dddddddddddddddddddddddddddddddd"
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
static void mixed_trip(void){
  const char *names[]={"Pear","Rice","Soap"}, *qty[]={"3","1 kg","2 bars"};
  const char *groups[]={"Fruit","Grains","Bath"};
  for(int pos=0;pos<3;pos++) {
    char rows[192];
    snprintf(rows,sizeof rows,"trip\t%d\t3" R1 "\nb00000002\tGrains\tRice\t1 kg\nb00000003\tBath\tSoap\t2 bars",pos);
    sync_now();page(names[pos],qty[pos],rows,"0/3 here");STR(Group,groups[pos]);show();
    CHECK(aisle.count==3 && active(names[pos]) && label("0/3 here")>=0);
    CHECK(label(groups[pos])>=0 && labels[label(groups[pos])].rect.y<53);
    for(int i=0;i<3;i++) {
      int title=label(names[i]), amount=label(qty[i]);
      CHECK(title>=0 && amount>=0 && active(names[i])==(pos==i));
      CHECK((labels[title].rect.y-53)/44==i && (labels[amount].rect.y-53)/44==i);
      int group=label(groups[i]);
      CHECK(group>=0 && labels[group].color==GColorCyan);
      if(i!=pos) {
        CHECK(labels[group].rect.y>=labels[title].rect.y+labels[title].rect.h);
        CHECK(labels[group].rect.y+labels[group].rect.h<=53+44*(i+1));
      }
    }
  }
}
static void consistent_rows(void){
  const char *names[]={"Salt","Little green peas","White chili flakes","Crème de citron"};
  int baseline=-1;const char *font=NULL;
  for(int i=0;i<4;i++) for(int count=1;count<=3;count+=2) {
    char rows[240];
    snprintf(rows,sizeof rows,"trip\t0\t%d\nb00000001\tFruit\t%s\t%s",count,names[i],count==1?"":R2 R3);
    sync_now();page(names[i],"",rows,count==1?"2/3 here":"0/3 here");show();
    int title=label(names[i]);CHECK(active(names[i]));
    CHECK(labels[title].align==GTextAlignmentLeft && labels[title].rect.x==5);
    CHECK(paper[53]==GColorWhite && paper[96]==GColorWhite && paper[97]!=GColorWhite);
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
  click("select");CHECK(active("Bun") && label("Adding Berry")>=0 && label("2 pending")>=0);
  move_key("up");CHECK(active("Lime") && sends==1 && label("0/5 here")>=0);
  page("Lime","2","trip\t0\t4" NEXT R5,"1/5 here");ack(B,"Pear","trip:00000001",shortTTL);show();
  CHECK(active("Lime") && sends==2 && SENT(Ref,"trip:00000003") && SENT(Token,B) && buzzes==1);
  page("Bun","","trip\t1\t3\nb00000002\tFruit\tLime\t2" R4 R5,"2/5 here");STR(Group,"Bread");
  ack(C,"Berry","trip:00000003",shortTTL);show();
  CHECK(active("Lime") && label("2/5 here")>=0 && sends==2 && buzzes==2 && !ui.request);
  back(NULL,NULL);paint();CHECK(active("Undo Berry"));click("select");CHECK(SENT(Op,"undo") && SENT(Token,C));
}
static void moving_list(void){
  five(false);click("down");advance(36);paint();
  CHECK(!sends && !ui.request && paper[53]!=GColorWhite && paper[90]==GColorWhite && paper[100]==GColorWhite);
  CHECK(label("Pear")>=0 && label("Berry")>=0 && label("Bun")==-1);
  advance(130);paint();CHECK(active("Lime") && labels[label("Lime")].rect.y==103);
  move_key("down");CHECK(active("Berry") && label("Pear")>=0);
  click("down");advance(40);paint();
  CHECK(label("Lime")>=0 && labels[label("Lime")].rect.y>59 && labels[label("Lime")].rect.y<103);
  advance(140);paint();CHECK(active("Bun") && label("Lime")>=0 && label("Milk")==-1);
  move_key("up");CHECK(active("Berry") && label("Lime")>=0 && label("Bun")>=0 && !sends);
  move_key("down");move_key("down");CHECK(active("Milk") && label("Berry")>=0 && !sends);
  move_key("down");CHECK(active("Pear") && label("Berry")>=0 && !sends);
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
  click("select");CHECK(sends==1 && label("Loading...")==-1);
  page("Green","","trip\t2\t12\nb00000007\tTea\tRose\t\nb00000008\tTea\tBlack\t" EXTRA ALL R5,"0/12 here");
  STR(Group,"Tea");STR(Hint,"EDIT");STR(Action,B);show();CHECK(active("Green"));
  move_key("up");move_key("up");CHECK(active("Rose"));click("select");
  CHECK(sends==2 && SENT(Op,"check") && SENT(Ref,"trip:00000007"));
  move_key("up");CHECK(sends==2 && active("Black") && label("1 pending - edge")>=0);
  move_key("down");CHECK(active("Green") && label("1 pending - edge")==-1 && sends==2);
  stop("lost");paint();advance(800);click("select");
}
static void consent_prompt(void){
  memset(&in,0,sizeof in);STR(State,"confirmCart");STR(Token,A);STR(Hint,"A1B2C3D4");show();
  CHECK(label("Cart access")>=0 && label("Compare code")>=0 && active("A1B2C3D4"));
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
  cart_page(NULL);CHECK(active("Pear") && label("Bun")>=0 && label("Milk")>=0 && label("Cart 1/3")>=0);
  click("down");advance(36);paint();CHECK(paper[90]==GColorWhite && paper[105]==GColorWhite && !sends);
  advance(150);paint();CHECK(active("Bun") && label("Cart 2/3")>=0 && label("Bread")>=0);
  move_key("down");CHECK(active("Milk") && label("East")>=0 && label("Cart 3/3")>=0 && !sends);
  click("select");CHECK(SENT(Op,"sync") && SENT(Ref,""));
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
  CHECK(active("Pear") && label("Cart 1/2")>=0 && label("Returned Bun")>=0 && buzzes==1 && eligible());
  back(NULL,NULL);paint();CHECK(active("Undo Pear"));back(NULL,NULL);paint();
  advance(700);click("select");CHECK(SENT(Op,"return") && SENT(Ref,"trip-c:00000001"));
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
  start(false);click("select");back(NULL,NULL);paint();back(NULL,NULL);paint();click("select");
  CHECK(waiting==1 && sends==1 && active("Lime"));
  first(false);show();advance(800);down(NULL,"select");advance(649);CHECK(sends==1);
  advance(1);CHECK(sends==2 && SENT(Op,"undo") && SENT(Token,B));
  page("Pear","3","trip\t0\t4" ALL,"1/5 here");STR(Hint,"EDIT");STR(Action,C);show();
  up(NULL,"select");paint();CHECK(sends==2 && !waiting && !eligible() && active("Pear"));
  advance(800);click("select");advance(800);down(NULL,"select");advance(700);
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
        case 4:advance(67000);break;
        case 5:memset(&in,0,sizeof in);STR(State,"sample");show();break;
      }
    }else{
      if(fault==6)send_error=1;
      show();send_error=0;CHECK(sends==2 && SENT(Op,"undo"));
      switch(fault){
        case 7:advance(67000);break;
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
  CHECK(label("View only")>=0 && label("Trip changed or locked")>=0 && label("Check phone; reconnect")>=0);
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
  CHECK(label("View only")>=0 && label("Check phone; reconnect")>=0 && !eligible());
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
    if(mode==3)advance(67000);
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
  advance(100000);CHECK(sends==2);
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
  if(SENT(Op,"check"))CHECK(SENT(Ref,field(&in,MESSAGE_KEY_Ref)));
  show();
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
    CHECK(label("Now and on future")>=0 && label("solo trips")>=0 && label("Up: allow cart")>=0);
    if(!strcmp(mode,"saved")){
      back(NULL,NULL);paint();CHECK(sends==1 && active("Pear"));
      click("select");CHECK(SENT(Op,"sync") && SENT(Token,"") && !waiting);advance(2200);paint();
      CHECK(label("Loading...")==-1 && active("Pear") && label("Refreshing...")>=0);
      CHECK(label("Market")>=0 && label("1/5 here")>=0 && label("View only")>=0 && !buzzes);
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
  click("down");CHECK(slide.timer);advance(150);paint();CHECK(active("Berry"));move_key("up");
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
  stop("setup");open_trip=true;sync_now();send_request(NULL);CHECK(SENT(Op,"launch"));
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
int main(int argc,char **argv){
  if(argc==3 && !strcmp(argv[1],"--bridge")){bridge_wait(argv[2]);return 0;}
  saved_launch();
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
  cart_movement();advance(700);
  moving_list();
  consent_prompt();
  large_trip();
  full_and_held();
  skip_pending(false);skip_pending(true);advance(650);
  mixed_trip();
  consistent_rows();
  sync_now();page("Pear","3","trip\t0\t4" ALL,"1/5 here");show();
  CHECK(active("Pear") && label("3")>=0 && label("Lime")>=0 && label("Berry")>=0 && label("Bun")==-1);
  CHECK(label("Market")>=0 && label("Fruit")>=0 && label("1/5 here")>=0 && label("View only")>=0);
  sends=0;move_key("down");CHECK(!sends && active("Lime") && label("Pear")>=0 && label("Bun")==-1);
  move_key("down");CHECK(!sends && !ui.request);
  CHECK(active("Berry") && label("Pear")>=0 && label("Lime")>label("Pear") && label("Berry")>label("Lime"));
  CHECK(label("1 kg")>=0 && label("Bun")==-1);click("select");CHECK(SENT(Op,"sync"));
  start(false);click("select");
  CHECK(sends==1 && SENT(Op,"check") && SENT(Token,A) && SENT(Ref,"trip:00000001"));
  CHECK(active("Lime") && label("Berry")>=0 && label("1/5 here")>=0 && !buzzes);
  CHECK(label("Pear")==-1 && label("Bun")>label("Berry"));
  CHECK(label("Bread")>label("Bun") && labels[label("Fruit")].rect.y<53);
  CHECK(label("Adding Pear")>=0 && paper[195]==GColorYellow && label("1 pending")>=0);
  advance(95);click("select");CHECK(active("Lime") && sends==1);
  advance(165);click("select");CHECK(active("Lime") && sends==1);
  advance(230);click("select");CHECK(active("Lime") && sends==1); // no quiet gap yet
  advance(630);click("select");CHECK(active("Berry") && sends==1 && label("2 pending")>=0);
  CHECK(label("Lime")==-1 && label("Pear")==-1 && label("Bun")>label("Berry"));
  advance(630);click("select");CHECK(active("Bun") && label("Bread")>=0 && label("Fruit")==-1);
  CHECK(label("Adding Berry")>=0 && label("3 pending - wait")>=0 && sends==1);
  advance(630);click("select");click("up");click("down");back(NULL,NULL);paint();
  CHECK(active("Undo Berry"));back(NULL,NULL);paint();
  CHECK(active("Bun") && label("3 pending - wait")>=0 && sends==1 && !buzzes);
  first(false);show();
  CHECK(sends==2 && SENT(Token,B) && SENT(Ref,"trip:00000002") && label("2 pending")>=0 && buzzes==1);
  CHECK(active("Bun") && paper[195]==GColorYellow && label("2/5 here")>=0);
  show();CHECK(sends==2 && buzzes==1);
  page("Berry","1 kg","trip\t0\t2" LAST,"3/5 here");ack(C,"Lime","trip:00000002",false);show();
  CHECK(sends==3 && SENT(Token,C) && SENT(Ref,"trip:00000003") && label("1 pending")>=0 && buzzes==2);
  page("Bun","","trip\t0\t1" R4,"4/5 here");STR(Group,"Bread");ack(D,"Berry","trip:00000003",false);show();
  CHECK(sends==3 && !ui.request && active("Bun") && label("4/5 here")>=0 && buzzes==3);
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
      case 8:advance(67000);break;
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
  CHECK(active("Lime") && sends==1 && label("1 pending")>=0);
  advance(700);down(NULL,"select");first(true);show();advance(800);up(NULL,"select");paint();
  CHECK(active("Lime") && sends==1 && !ui.request && eligible());
  sync_now();down(NULL,"select");page("Berry","1 kg","trip\t1\t3" NEXT,"2/5 here");
  STR(Hint,"EDIT");STR(Action,C);show();up(NULL,"select");paint();
  CHECK(sends==1 && !ui.request && active("Berry"));
  sync_now();page("Lime","2","trip\t0\t3" NEXT,"2/5 here");STR(Hint,"EDIT");STR(Action,D);
  receive(&in,NULL);down(NULL,"select");paint();up(NULL,"select");
  CHECK(sends==1 && !ui.request && active("Lime"));
  click("select");CHECK(sends==2 && SENT(Op,"check") && SENT(Token,D));
  stop("lost");advance(900);paint();click("select");buzzes=0;
  page("Bun","","trip\t0\t1" R4,"4/5 here");STR(Group,"Bread");STR(Hint,"EDIT");STR(Action,A);show();
  advance(630);click("select");CHECK(label("Finishing...")>=0 && label("Adding Bun")>=0);
  CHECK(label("4/5 here")>=0 && label("All collected")==-1 && !buzzes);
  advance(630);click("select");CHECK(label("1 pending")>=0 && SENT(Ref,"trip:00000004"));
  memset(&in,0,sizeof in);NUM(Seq,ui.seq);STR(State,"done");STR(Store,"Market");STR(Progress,"5/5 here");
  STR(Title,"All collected");NUM(Token,400);ack(B,"Bun","trip:00000004",false);show();
  CHECK(label("All collected")>=0 && paper[210]==GColorGreen && label("Got Bun")>=0 && buzzes==1);
  advance(3000);paint();CHECK(label("Got Bun")==-1 && eligible());
  down(NULL,"select");advance(800);up(NULL,"select");paint();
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
  #define LONG "Whole grain sourdough bread with toasted..."
  #define AMOUNT "500 g (large loaf)"
  page(LONG,AMOUNT,"trip\t0\t1\nb00000002\tBread\t" LONG "\t" AMOUNT,"4/5 here");STR(Group,"Bread");show();
  CHECK(active(LONG) && label(AMOUNT)>=0 && paper[96]==GColorWhite && paper[97]==GColorBlack);
  int name=label(LONG), amount=label(AMOUNT);
  CHECK(labels[name].align==GTextAlignmentLeft && labels[name].rect.x==5 && labels[name].rect.h>=40);
  CHECK(labels[amount].align==GTextAlignmentRight && labels[amount].rect.h>=40);
  CHECK(labels[name].rect.x+labels[name].rect.w<=labels[amount].rect.x);
  CHECK(labels[amount].rect.y+labels[amount].rect.h<=97);
  puts("Aisle callbacks passed");
}
