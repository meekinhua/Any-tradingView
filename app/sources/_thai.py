"""ของที่แหล่งราคาหุ้นไทยใช้ร่วมกัน: รายชื่อหุ้น เวลาไทย และการถามราคาทีละหลายตัว"""
import threading
import time

from providers import ProviderError
from sources import Source

INDEX = {"SET": "ดัชนีตลาดหลักทรัพย์", "SET50": "ดัชนีหุ้นใหญ่ 50 ตัว", "SET100": "ดัชนีหุ้นใหญ่ 100 ตัว"}
FIRST = ["PTT", "PTTEP", "DELTA", "AOT", "ADVANC", "CPALL", "KBANK", "SCB", "GULF"]  # ขึ้นใน watchlist ตั้งแต่แรก
# ตรวจกับ Yahoo แล้วว่ายังซื้อขายอยู่ (ธ.ค. 2026) ชื่อลงท้าย 80 = DR หุ้นต่างประเทศ
STOCKS = dict(x.split("|") for x in """BDMS|Bangkok Dusit Medical Services;BTS|BTS Group Holdings;CENTEL|Central Plaza Hotel;CRC|Central Retail Corporation;CPN|Central Pattana;
CCET|Cal-Comp Electronics;AWC|Asset World Corp;CPF|Charoen Pokphand Foods;CPALL|CP ALL;CBG|Carabao Group;BJC|Berli Jucker;BCP|Bangchak Corporation;
BBL|Bangkok Bank;AOT|Airports of Thailand;BEM|Bangkok Expressway and Metro;ADVANC|Advanced Info Service;BH|Bumrungrad Hospital;COM7|Com7;
BGRIM|B.Grimm Power;BANPU|Banpu;HMPRO|Home Product Center;KBANK|Kasikornbank;GULF|Gulf Development;PTT|PTT;KTB|Krung Thai Bank;
EGCO|Electricity Generating;KKP|Kiatnakin Phatra Bank;OR|PTT Oil and Retail Business;EA|Energy Absolute;DELTA|Delta Electronics;IVL|Indorama Ventures;
MINT|Minor International;LH|Land and Houses;OSP|Osotspa;KCE|KCE Electronics;KTC|Krungthai Card;GPSC|Global Power Synergy;GLOBAL|Siam Global House;
MTC|Muangthai Capital;TCAP|Thanachart Capital;SCC|Siam Cement;RATCH|Ratch Group;TTB|TMBThanachart Bank;SCGP|SCG Packaging;TIDLOR|Tidlor Holdings;
PTTGC|PTT Global Chemical;TLI|Thai Life Insurance;PTTEP|PTT Exploration and Production;TISCO|TISCO Financial Group;AMATA|Amata Corporation;SCB|SCB X;
TRUE|True Corporation;VGI|VGI;TU|Thai Union Group;ACE|Absolute Clean Energy;AEONTS|AEON Thana Sinsap;AAV|Asia Aviation;TOP|Thai Oil;WHA|WHA Corporation;
COCOCO|Thai Coconut;EASTW|Eastern Water Resources Development and Management;GFPT|GFPT;HANA|Hana Microelectronics;CKP|CK Power;DOHOME|Dohome;
ERW|Erawan Group;BLA|Bangkok Life Assurance;BA|Bangkok Airways;AP|AP;AURA|Aurora Design;BTG|Betagro;GUNKUL|Gunkul Engineering;
BCH|Bangkok Chain Hospital;CK|CH. Karnchang;BCPG|BCPG;CHG|Chularat Hospital;BAM|Bangkok Commercial Asset Management;MAJOR|Major Cineplex Group;MBK|MBK;
ITC|i-Tail Corporation;MEGA|Mega Lifesciences;MASTER|Master Style;JAS|Jasmine International;ORI|Origin Property;IRPC|IRPC;
JTS|Jasmine Technology Solution;LPN|L.P.N. Development;ITD|Italian-Thai Development;M|MK Restaurant Group;JMART|Jaymart Group Holdings;NEX|Nex Point;
MOSHI|Moshi Moshi Retail Corporation;ICHI|Ichitan Group;JMT|JMT Network Services;PR9|Praram 9 Hospital;PLANB|Plan B Media;RS|RS;PSL|Precious Shipping;
SPALI|Supalai;SINGER|Singer Thailand;RCL|Regional Container Lines;ROJNA|Rojana Industrial Park;SPRC|Star Petroleum Refining;SJWD|SCGJWD Logistics;
PSH|Pruksa Holding;SKY|Sky ICT;QH|Quality Houses;SPCG|SPCG;SISB|SISB;SAPPE|Sappe;SAWAD|Srisawad Corporation;SIRI|Sansiri;SABINA|Sabina;PRM|Prima Marine;
RBF|R&B Food Supply;PTG|PTG Energy;TIPH|Dhipaya Group Holdings;TQM|TQM Alpha;TVO|Thai Vegetable Oil;TTA|Thoresen Thai Agencies;SYNEX|Synnex;TTW|TTW;
STA|Sri Trang Agro-Industry;STGT|Sri Trang Gloves;THANI|Ratchthani Leasing;TASCO|Tipco Asphalt;TKN|Taokaenoi Food & Marketing;
THG|Thonburi Healthcare Group;TPIPL|TPI Polene;SUPER|Super Energy Corporation;TPIPP|TPI Polene Power;STECON|Stecon Group;TOA|TOA Paint;AJ|A.J. Plast;
BEC|BEC World;BLAND|Bangkok Land;BAFS|Bangkok Aviation Fuel Services;BBGI|BBGI;WICE|Wice Logistics;ALLA|Alla;ASK|Asia Sermkij Leasing;AU|After You;
CGH|Country Group Holdings;AH|AAPICO Hitech;BPS|BPS Technology;AAI|Asian Alliance International;ASW|Assetwise;ANAN|Ananda Development;
VIBHA|Vibhavadi Medical Center;WHAUP|WHA Utilities and Power;BRI|Britania;BYD|BYDH SECURITIES;CPNREIT|CPN Retail Growth Leasehold REIT;DEMCO|Demco;
ILM|Index Living Mall;ETC|Earth Tech Environment;DIF|Digital Telecommunications Infrastructur;INSET|Infraset;EKH|Ekachai Medical Care;
FSMART|Forth Smart Service;DUSIT|Dusit Thani;EPG|Eastern Polymer Group;III|Triple i Logistics;FPT|Frasers Property;FORTH|Forth Corporation;
DCC|Dynasty Ceramic;HUMAN|Humanica;DITTO|Ditto;IP|Inter Pharma;GABLE|G-Able;KCAR|Krungthai Car Rent and Lease;KISS|Rojukiss International;
KAMART|Karmarts;MTI|Muang Thai Insurance;MCOT|MCOT;KSL|Khon Kaen Sugar Industry;KTBSTMR|KTBST Mixed Freehold and Leasehold Real Estate Investment Trust;
JR|J.R.W. Utility;LHFG|LH Financial Group;KLINIQ|Klinique Medical Clinic;MK|M.K. Real Estate Development;MFEC|MFEC;MSC|Metro Systems Corporation;
MAGURO|Maguro Group;NETBAY|Netbay;MC|MC Group;NER|North East Rubber;MONO|Mono Next;LALIN|Lalin Property;
LHHOTEL|LH Hotel Leasehold Real Estate Inv Trust;SAMTEL|Samart Telcoms;PRTR|PRTR Group;PROUD|Proud Real Estate;S|Singha Estate;NSL|NSL Foods;
PDG|Prodigy;SAK|Saksiam Leasing;PLUS|Royal Plus;RAM|Ramkhamhaeng Hospital;QTC|QTC Energy;SAMART|Samart Corporation;ONEE|ONE Enterprise;
PLAT|Platinum Group;PRG|PRG Corporation;NOBLE|Noble Development;PCSGH|P.C.S. Machine Group Holding;NRF|NR Instant Produce;NYT|Namyong Terminal;
PM|Premier Marketing;SMPC|Sahamitr Pressure Container;SGC|SG Capital;SIS|SiS Distribution;SELIC|Selic Corp;SCM|Successmore Being;SCN|Scan Inter;
SMT|Stars Microelectronics;SNNP|Srinanaporn Marketing;SCAP|Srisawad Capital 1969;SNC|SNC Former;SCGD|SCG Decor;SEAFCO|Seafco;SFLEX|Starflex;
SCCC|Siam City Cement;SENA|Sena Development;SC|SC Asset Corporation;SGP|Siamgas and Petrochemicals;SICT|Silicon Craft Technology;
SHR|S Hotels and Resorts;SAT|Somboon Advance Technology;TIPCO|Tipco Foods;STPI|STP&I;STANLY|Thai Stanley Electric;SPI|Saha Pathana Inter-Holding;
SNP|S&P Syndicate;SO|Siamrajathanee;TEAMG|TEAM Consulting Engineering and Management;SSP|Sermsang Power Corporation;SVT|Sun Vending Technology;
TKS|T.K.S. Technologies;SUSCO|Susco;TFM|Thai Union Feedmill;TEAM|Team Precision;TK|Thitikorn;THANA|Thanasiri Group;TACC|T.A.C. Consumer;
SPA|Siam Wellness Group;TFG|Thaifoods Group;TNP|Thanapiriya;UTP|United Paper;TQR|TQR;WORK|Workpoint Entertainment;TPS|Practical Solution;TWPC|Thai Wah;
TPCH|TPC Power Holding;TSE|Thai Solar Energy;VRANDA|Veranda Resort;UNIQ|Unique Engineering and Construction;VNG|Vanachai Group;TMT|TMT Steel;
XPG|XSpring Capital;UBE|Ubon Bio Ethanol;TSTH|Tata Steel;XO|Exotic Food;WINNER|Winner Group Enterprise;TRC|TRC Construction;WGE|Well Graded Engineering;
UAC|UAC Global;1DIV|ThaiDEX SET High Dividend ETF;CPNCG|CPN Commercial Growth Leasehol Ord;
WHART|WHA Premium Growth Freehold And Leasehold Real Estate Investment Trust;TDEX|ThaiDEX SET50;
FTREIT|Frasers Property Thailand Industrial Freehold & Leasehold REIT;AIMIRT|AIM Industrial Growth Freehold and Leasehold Real Estate Investment Trust;
ALLY|Ally Freehold And Leasehold Real Estate Investment Trust;TFFIF|THAILAND FUTURE;UBOT|United Robotics & Artfcl Intllgnc ETF;UHERO|United Hero ETF;
ZIGA|Ziga Innovation;BMSCITH|BCAP MSCI Thailand ETF Fund;ZEN|ZEN Corporation Group;GLD|KTAM Gold ETF Tracker;CHINA|W.I.S.E. KTAM CSI 300 China Tracker;
TSLA80|Tesla;AMZN80|Amazon.com;PINGAN80|Ping An Insurance (Group) Company of China;NVDA80|NVIDIA Corporation;BABA80|Alibaba Group;
3BBIF|3BB INTERNET INFRASTRUCTURE FUND ORD;AAPL80|Apple;XIAOMI80|Xiaomi Corporation;BYDCOM80|BYD;AMD80|Advanced Micro Devices;GOOG80|Alphabet;
TENCENT80|Tencent;E1VFVN3001|DCVFMVN30 ETF;META80|Meta Platforms;MSFT80|Microsoft Corporation;FUEVFVND01|VFMVN Diamond ETF""".replace("\n", "").split(";"))


class Thai(Source):
    """เวลาแท่ง = เวลาไทย แท่งวันจึงเริ่มเที่ยงคืนไทย"""
    offset, money = 7, "THB"
    every = 1.0  # ถามราคาทั้งกระดานใหม่ทุกกี่วินาที
    rest = 10    # ต้นทางตอบผิดพลาด: พักกี่วินาทีก่อนถามใหม่

    def __init__(self):
        super().__init__()
        self.wanted, self.fails, self.guard = {}, {}, threading.Lock()

    def _symbols(self):
        rows = [{"name": n, "description": d, "group": "ดัชนี", "digits": 2, "visible": True} for n, d in INDEX.items()]
        order = [*FIRST, *sorted(set(STOCKS) - set(FIRST))]
        return rows + [{"name": n, "description": STOCKS[n], "group": "DR หุ้นต่างประเทศ" if n.endswith("80") else "หุ้นไทย", "digits": 2, "visible": n in FIRST} for n in order]

    def symbols(self):
        return self.cached("symbols", 3600, self._symbols)

    def careful(self, key, seconds, fn):
        """เหมือน cached แต่ถ้าพลาด จะไม่ถามซ้ำรัวๆ ให้ต้นทางบล็อก"""
        def run():
            t, e = self.fails.get(key, (0, None))
            if e and time.monotonic() - t < self.rest:
                raise e
            try:
                value = fn()
            except ProviderError as err:
                self.fails[key] = (time.monotonic(), err)
                raise
            self.fails.pop(key, None)
            return value
        return self.cached(key, seconds, run)

    def board(self, symbol):
        """ราคาของทุกตัวที่หน้าเว็บดูอยู่ ถามรวมทีเดียว"""
        with self.guard:
            now = time.monotonic()
            if not self.wanted:
                self.wanted = {s["name"]: now for s in self.symbols() if s["visible"]}
            self.wanted[symbol] = now
            names = [s for s, t in self.wanted.items() if now - t < 60]
        got = self.careful("board", self.every, lambda: self.ask(names)).get(symbol)
        return got or self.careful(("one", symbol), self.every, lambda: self.ask([symbol])).get(symbol)

    def ask(self, names):
        """{symbol: (ราคา, ราคาปิดก่อนหน้า)} ตัวที่ไม่มีราคาไม่ต้องใส่"""
        raise NotImplementedError

    def quote(self, symbol):
        self._digits(symbol)
        q = self.board(symbol)
        if not q:
            raise ProviderError(f"ยังไม่มีราคาของ {symbol}")
        return {"symbol": symbol, "bid": q[0], "ask": q[0], "price": q[0], "prev": q[1]}

    def spec(self, symbol):
        lot = 1 if symbol in INDEX else 100
        return {**super().spec(symbol), "min": 1, "max": 10_000_000, "step": 1, "start": lot}
