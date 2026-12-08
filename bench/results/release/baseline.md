# baseline

## node (5 rounds)

browser: n/a
core gzip: 2939 B of 10240 B (within budget)
timer-pair overhead ms: 0.0000420 [0.0000420..0.0000420] range 0 relative 0%
clock resolution ms: 0.0000410 [0.0000410..0.0000410] range 0 relative 0%

### Point workloads (scale|workload|implementation)

| case | metric | median [min..max] range relative |
| --- | --- | --- |
| 100000\|ycsb-a\|bananadb | throughput | 842534.418 [520334.038..1010751.873] range 490417.835 relative 58.21% |
| 100000\|ycsb-a\|bananadb | p50Ms | 0.001333 [0.001167..0.001833] range 0.000666 relative 49.96% |
| 100000\|ycsb-a\|bananadb | p99Ms | 0.002500 [0.002250..0.003542] range 0.001292 relative 51.68% |
| 100000\|ycsb-a\|bananadb | readThroughput | 421267.209 [260167.019..505375.937] range 245208.917 relative 58.21% |
| 100000\|ycsb-a\|bananadb | readP50Ms | 0.001042 [0.000916..0.001375] range 0.000459 relative 44.05% |
| 100000\|ycsb-a\|bananadb | readP99Ms | 0.001625 [0.001458..0.002292] range 0.000834 relative 51.32% |
| 100000\|ycsb-a\|bananadb | updateThroughput | 421267.209 [260167.019..505375.937] range 245208.917 relative 58.21% |
| 100000\|ycsb-a\|bananadb | updateP50Ms | 0.001833 [0.001708..0.002458] range 0.000750 relative 40.92% |
| 100000\|ycsb-a\|bananadb | updateP99Ms | 0.002584 [0.002416..0.004333] range 0.001917 relative 74.19% |
| 100000\|ycsb-a\|lokijs | throughput | 41842.957 [38032.102..41976.817] range 3944.715 relative 9.427% |
| 100000\|ycsb-a\|lokijs | p50Ms | 0.03554 [0.03375..0.04021] range 0.006458 relative 18.17% |
| 100000\|ycsb-a\|lokijs | p99Ms | 0.06271 [0.06104..0.1640] range 0.1030 relative 164.2% |
| 100000\|ycsb-a\|lokijs | readThroughput | 20921.478 [19016.051..20988.408] range 1972.357 relative 9.427% |
| 100000\|ycsb-a\|lokijs | readP50Ms | 0.000917 [0.000875..0.001459] range 0.000584 relative 63.69% |
| 100000\|ycsb-a\|lokijs | readP99Ms | 0.001917 [0.001500..0.003750] range 0.002250 relative 117.4% |
| 100000\|ycsb-a\|lokijs | updateThroughput | 20921.478 [19016.051..20988.408] range 1972.357 relative 9.427% |
| 100000\|ycsb-a\|lokijs | updateP50Ms | 0.04504 [0.04350..0.06254] range 0.01904 relative 42.27% |
| 100000\|ycsb-a\|lokijs | updateP99Ms | 0.06575 [0.06375..0.2174] range 0.1536 relative 233.7% |
| 100000\|ycsb-a\|native | throughput | 11443011.419 [4022043.210..15311004.785] range 11288961.575 relative 98.65% |
| 100000\|ycsb-a\|native | p50Ms | 0.000208 [0.000125..0.000458] range 0.000333 relative 160.1% |
| 100000\|ycsb-a\|native | p99Ms | 0.000625 [0.000417..0.001042] range 0.000625 relative 100.0% |
| 100000\|ycsb-a\|native | readThroughput | 5721505.710 [2011021.605..7655502.392] range 5644480.787 relative 98.65% |
| 100000\|ycsb-a\|native | readP50Ms | 0.000166 [0.0000830..0.000334] range 0.000251 relative 151.2% |
| 100000\|ycsb-a\|native | readP99Ms | 0.000542 [0.000375..0.000875] range 0.000500 relative 92.25% |
| 100000\|ycsb-a\|native | updateThroughput | 5721505.710 [2011021.605..7655502.392] range 5644480.787 relative 98.65% |
| 100000\|ycsb-a\|native | updateP50Ms | 0.000250 [0.000166..0.000583] range 0.000417 relative 166.8% |
| 100000\|ycsb-a\|native | updateP99Ms | 0.000667 [0.000500..0.001125] range 0.000625 relative 93.70% |
| 100000\|ycsb-b\|bananadb | throughput | 1183587.593 [502863.881..1199322.383] range 696458.502 relative 58.84% |
| 100000\|ycsb-b\|bananadb | p50Ms | 0.000875 [0.000875..0.001708] range 0.000833 relative 95.20% |
| 100000\|ycsb-b\|bananadb | p99Ms | 0.002042 [0.001959..0.003875] range 0.001916 relative 93.83% |
| 100000\|ycsb-b\|bananadb | readThroughput | 1127248.824 [478927.560..1142234.637] range 663307.077 relative 58.84% |
| 100000\|ycsb-b\|bananadb | readP50Ms | 0.000875 [0.000875..0.001667] range 0.000792 relative 90.51% |
| 100000\|ycsb-b\|bananadb | readP99Ms | 0.001417 [0.001375..0.002458] range 0.001083 relative 76.43% |
| 100000\|ycsb-b\|bananadb | updateThroughput | 56338.769 [23936.321..57087.745] range 33151.425 relative 58.84% |
| 100000\|ycsb-b\|bananadb | updateP50Ms | 0.001834 [0.001750..0.003458] range 0.001708 relative 93.13% |
| 100000\|ycsb-b\|bananadb | updateP99Ms | 0.002625 [0.002542..0.006875] range 0.004333 relative 165.1% |
| 100000\|ycsb-b\|lokijs | throughput | 292187.100 [258273.495..327598.092] range 69324.596 relative 23.73% |
| 100000\|ycsb-b\|lokijs | p50Ms | 0.000792 [0.000750..0.000875] range 0.000125 relative 15.78% |
| 100000\|ycsb-b\|lokijs | p99Ms | 0.04996 [0.04592..0.05396] range 0.008041 relative 16.10% |
| 100000\|ycsb-b\|lokijs | readThroughput | 278278.994 [245979.677..312004.423] range 66024.745 relative 23.73% |
| 100000\|ycsb-b\|lokijs | readP50Ms | 0.000792 [0.000750..0.000834] range 0.0000840 relative 10.61% |
| 100000\|ycsb-b\|lokijs | readP99Ms | 0.001500 [0.001375..0.001667] range 0.000292 relative 19.47% |
| 100000\|ycsb-b\|lokijs | updateThroughput | 13908.106 [12293.818..15593.669] range 3299.851 relative 23.73% |
| 100000\|ycsb-b\|lokijs | updateP50Ms | 0.04563 [0.04262..0.04912] range 0.006500 relative 14.25% |
| 100000\|ycsb-b\|lokijs | updateP99Ms | 0.06250 [0.05962..0.07333] range 0.01371 relative 21.93% |
| 100000\|ycsb-b\|native | throughput | 25769963.561 [6243306.655..38621446.103] range 32378139.448 relative 125.6% |
| 100000\|ycsb-b\|native | p50Ms | 0.0000830 [0.0000420..0.000375] range 0.000333 relative 401.2% |
| 100000\|ycsb-b\|native | p99Ms | 0.000375 [0.000292..0.000917] range 0.000625 relative 166.7% |
| 100000\|ycsb-b\|native | readThroughput | 24543313.296 [5946125.258..36783065.268] range 30836940.010 relative 125.6% |
| 100000\|ycsb-b\|native | readP50Ms | 0.0000830 [0.0000420..0.000375] range 0.000333 relative 401.2% |
| 100000\|ycsb-b\|native | readP99Ms | 0.000375 [0.000292..0.000917] range 0.000625 relative 166.7% |
| 100000\|ycsb-b\|native | updateThroughput | 1226650.266 [297181.397..1838380.834] range 1541199.438 relative 125.6% |
| 100000\|ycsb-b\|native | updateP50Ms | 0.000167 [0.0000840..0.000667] range 0.000583 relative 349.1% |
| 100000\|ycsb-b\|native | updateP99Ms | 0.000458 [0.000417..0.001209] range 0.000792 relative 172.9% |
| 100000\|ycsb-c\|bananadb | throughput | 1084874.075 [933275.949..1257386.043] range 324110.093 relative 29.88% |
| 100000\|ycsb-c\|bananadb | p50Ms | 0.000958 [0.000834..0.001042] range 0.000208 relative 21.71% |
| 100000\|ycsb-c\|bananadb | p99Ms | 0.001500 [0.001334..0.001666] range 0.000332 relative 22.13% |
| 100000\|ycsb-c\|bananadb | readThroughput | 1084874.075 [933275.949..1257386.043] range 324110.093 relative 29.88% |
| 100000\|ycsb-c\|bananadb | readP50Ms | 0.000958 [0.000834..0.001042] range 0.000208 relative 21.71% |
| 100000\|ycsb-c\|bananadb | readP99Ms | 0.001500 [0.001334..0.001666] range 0.000332 relative 22.13% |
| 100000\|ycsb-c\|bananadb | updateThroughput | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|bananadb | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|bananadb | updateP99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|lokijs | throughput | 1180855.382 [1033282.459..1324141.584] range 290859.125 relative 24.63% |
| 100000\|ycsb-c\|lokijs | p50Ms | 0.000708 [0.000667..0.000750] range 0.0000830 relative 11.72% |
| 100000\|ycsb-c\|lokijs | p99Ms | 0.001125 [0.001041..0.001375] range 0.000334 relative 29.69% |
| 100000\|ycsb-c\|lokijs | readThroughput | 1180855.382 [1033282.459..1324141.584] range 290859.125 relative 24.63% |
| 100000\|ycsb-c\|lokijs | readP50Ms | 0.000708 [0.000667..0.000750] range 0.0000830 relative 11.72% |
| 100000\|ycsb-c\|lokijs | readP99Ms | 0.001125 [0.001041..0.001375] range 0.000334 relative 29.69% |
| 100000\|ycsb-c\|lokijs | updateThroughput | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|lokijs | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|lokijs | updateP99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|native | throughput | 35957749.644 [22820560.412..43050624.665] range 20230064.252 relative 56.26% |
| 100000\|ycsb-c\|native | p50Ms | 0.0000420 [0.0000420..0.000250] range 0.000208 relative 495.2% |
| 100000\|ycsb-c\|native | p99Ms | 0.000292 [0.000208..0.000625] range 0.000417 relative 142.8% |
| 100000\|ycsb-c\|native | readThroughput | 35957749.644 [22820560.412..43050624.665] range 20230064.252 relative 56.26% |
| 100000\|ycsb-c\|native | readP50Ms | 0.0000420 [0.0000420..0.000250] range 0.000208 relative 495.2% |
| 100000\|ycsb-c\|native | readP99Ms | 0.000292 [0.000208..0.000625] range 0.000417 relative 142.8% |
| 100000\|ycsb-c\|native | updateThroughput | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|native | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|native | updateP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-a\|bananadb | throughput | 1446914.079 [795364.573..1456592.771] range 661228.198 relative 45.70% |
| 10000\|ycsb-a\|bananadb | p50Ms | 0.000833 [0.000833..0.001166] range 0.000333 relative 39.98% |
| 10000\|ycsb-a\|bananadb | p99Ms | 0.001750 [0.001667..0.002500] range 0.000833 relative 47.60% |
| 10000\|ycsb-a\|bananadb | readThroughput | 723457.039 [397682.286..728296.385] range 330614.099 relative 45.70% |
| 10000\|ycsb-a\|bananadb | readP50Ms | 0.000334 [0.000333..0.000709] range 0.000376 relative 112.6% |
| 10000\|ycsb-a\|bananadb | readP99Ms | 0.000917 [0.000917..0.001458] range 0.000541 relative 59.00% |
| 10000\|ycsb-a\|bananadb | updateThroughput | 723457.039 [397682.286..728296.385] range 330614.099 relative 45.70% |
| 10000\|ycsb-a\|bananadb | updateP50Ms | 0.000917 [0.000916..0.001459] range 0.000543 relative 59.21% |
| 10000\|ycsb-a\|bananadb | updateP99Ms | 0.001834 [0.001750..0.002625] range 0.000875 relative 47.71% |
| 10000\|ycsb-a\|lokijs | throughput | 273495.729 [191561.732..284550.874] range 92989.142 relative 34.00% |
| 10000\|ycsb-a\|lokijs | p50Ms | 0.005084 [0.004958..0.006416] range 0.001458 relative 28.68% |
| 10000\|ycsb-a\|lokijs | p99Ms | 0.009416 [0.008625..0.01508] range 0.006458 relative 68.59% |
| 10000\|ycsb-a\|lokijs | readThroughput | 136747.864 [95780.866..142275.437] range 46494.571 relative 34.00% |
| 10000\|ycsb-a\|lokijs | readP50Ms | 0.000459 [0.000458..0.000875] range 0.000417 relative 90.85% |
| 10000\|ycsb-a\|lokijs | readP99Ms | 0.000917 [0.000875..0.001625] range 0.000750 relative 81.79% |
| 10000\|ycsb-a\|lokijs | updateThroughput | 136747.864 [95780.866..142275.437] range 46494.571 relative 34.00% |
| 10000\|ycsb-a\|lokijs | updateP50Ms | 0.006958 [0.006334..0.009500] range 0.003166 relative 45.50% |
| 10000\|ycsb-a\|lokijs | updateP99Ms | 0.01021 [0.009000..0.02317] range 0.01417 relative 138.8% |
| 10000\|ycsb-a\|native | throughput | 37959163.532 [11933816.248..41721585.601] range 29787769.353 relative 78.47% |
| 10000\|ycsb-a\|native | p50Ms | 0.0000420 [0.0000420..0.000125] range 0.0000830 relative 197.6% |
| 10000\|ycsb-a\|native | p99Ms | 0.000208 [0.000166..0.000542] range 0.000376 relative 180.8% |
| 10000\|ycsb-a\|native | readThroughput | 18979581.766 [5966908.124..20860792.801] range 14893884.676 relative 78.47% |
| 10000\|ycsb-a\|native | readP50Ms | 0.0000410 [0.0000410..0.0000830] range 0.0000420 relative 102.4% |
| 10000\|ycsb-a\|native | readP99Ms | 0.000125 [0.000125..0.000375] range 0.000250 relative 200.0% |
| 10000\|ycsb-a\|native | updateThroughput | 18979581.766 [5966908.124..20860792.801] range 14893884.676 relative 78.47% |
| 10000\|ycsb-a\|native | updateP50Ms | 0.0000420 [0.0000420..0.000167] range 0.000125 relative 297.6% |
| 10000\|ycsb-a\|native | updateP99Ms | 0.000208 [0.000167..0.000584] range 0.000417 relative 200.5% |
| 10000\|ycsb-b\|bananadb | throughput | 1859282.036 [1088771.140..1963886.324] range 875115.183 relative 47.07% |
| 10000\|ycsb-b\|bananadb | p50Ms | 0.000541 [0.000500..0.000875] range 0.000375 relative 69.32% |
| 10000\|ycsb-b\|bananadb | p99Ms | 0.001667 [0.001417..0.002458] range 0.001041 relative 62.45% |
| 10000\|ycsb-b\|bananadb | readThroughput | 1766132.006 [1034223.706..1865495.619] range 831271.913 relative 47.07% |
| 10000\|ycsb-b\|bananadb | readP50Ms | 0.000500 [0.000500..0.000834] range 0.000334 relative 66.80% |
| 10000\|ycsb-b\|bananadb | readP99Ms | 0.000917 [0.000834..0.001500] range 0.000666 relative 72.63% |
| 10000\|ycsb-b\|bananadb | updateThroughput | 93150.030 [54547.434..98390.705] range 43843.271 relative 47.07% |
| 10000\|ycsb-b\|bananadb | updateP50Ms | 0.001541 [0.001333..0.002083] range 0.000750 relative 48.67% |
| 10000\|ycsb-b\|bananadb | updateP99Ms | 0.002167 [0.001917..0.005958] range 0.004041 relative 186.5% |
| 10000\|ycsb-b\|lokijs | throughput | 1348981.519 [1032151.520..1403348.052] range 371196.532 relative 27.52% |
| 10000\|ycsb-b\|lokijs | p50Ms | 0.000416 [0.000375..0.000583] range 0.000208 relative 50.00% |
| 10000\|ycsb-b\|lokijs | p99Ms | 0.007292 [0.006875..0.008084] range 0.001209 relative 16.58% |
| 10000\|ycsb-b\|lokijs | readThroughput | 1281397.545 [980440.729..1333040.314] range 352599.586 relative 27.52% |
| 10000\|ycsb-b\|lokijs | readP50Ms | 0.000416 [0.000375..0.000542] range 0.000167 relative 40.14% |
| 10000\|ycsb-b\|lokijs | readP99Ms | 0.000750 [0.000584..0.001125] range 0.000541 relative 72.13% |
| 10000\|ycsb-b\|lokijs | updateThroughput | 67583.974 [51710.791..70307.737] range 18596.946 relative 27.52% |
| 10000\|ycsb-b\|lokijs | updateP50Ms | 0.006542 [0.006209..0.007417] range 0.001208 relative 18.47% |
| 10000\|ycsb-b\|lokijs | updateP99Ms | 0.009125 [0.008041..0.01696] range 0.008917 relative 97.72% |
| 10000\|ycsb-b\|native | throughput | 55745891.644 [40421610.875..58777918.899] range 18356308.024 relative 32.93% |
| 10000\|ycsb-b\|native | p50Ms | 0.0000410 [0.0000410..0.0000420] range 0.00000100 relative 2.439% |
| 10000\|ycsb-b\|native | p99Ms | 0.000125 [0.0000840..0.000250] range 0.000166 relative 132.8% |
| 10000\|ycsb-b\|native | readThroughput | 52953022.473 [38396488.170..55833145.162] range 17436656.992 relative 32.93% |
| 10000\|ycsb-b\|native | readP50Ms | 0.0000410 [0.0000410..0.0000420] range 0.00000100 relative 2.439% |
| 10000\|ycsb-b\|native | readP99Ms | 0.000125 [0.0000830..0.000250] range 0.000167 relative 133.6% |
| 10000\|ycsb-b\|native | updateThroughput | 2792869.171 [2025122.705..2944773.737] range 919651.032 relative 32.93% |
| 10000\|ycsb-b\|native | updateP50Ms | 0.0000420 [0.0000420..0.0000830] range 0.0000410 relative 97.62% |
| 10000\|ycsb-b\|native | updateP99Ms | 0.000167 [0.000125..0.000416] range 0.000291 relative 174.3% |
| 10000\|ycsb-c\|bananadb | throughput | 1745239.811 [857678.649..1864571.278] range 1006892.629 relative 57.69% |
| 10000\|ycsb-c\|bananadb | p50Ms | 0.000541 [0.000500..0.001083] range 0.000583 relative 107.8% |
| 10000\|ycsb-c\|bananadb | p99Ms | 0.000917 [0.000875..0.001750] range 0.000875 relative 95.42% |
| 10000\|ycsb-c\|bananadb | readThroughput | 1745239.811 [857678.649..1864571.278] range 1006892.629 relative 57.69% |
| 10000\|ycsb-c\|bananadb | readP50Ms | 0.000541 [0.000500..0.001083] range 0.000583 relative 107.8% |
| 10000\|ycsb-c\|bananadb | readP99Ms | 0.000917 [0.000875..0.001750] range 0.000875 relative 95.42% |
| 10000\|ycsb-c\|bananadb | updateThroughput | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|bananadb | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|bananadb | updateP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|lokijs | throughput | 2335476.620 [1308304.737..2491776.256] range 1183471.519 relative 50.67% |
| 10000\|ycsb-c\|lokijs | p50Ms | 0.000375 [0.000375..0.000792] range 0.000417 relative 111.2% |
| 10000\|ycsb-c\|lokijs | p99Ms | 0.000708 [0.000542..0.001333] range 0.000791 relative 111.7% |
| 10000\|ycsb-c\|lokijs | readThroughput | 2335476.620 [1308304.737..2491776.256] range 1183471.519 relative 50.67% |
| 10000\|ycsb-c\|lokijs | readP50Ms | 0.000375 [0.000375..0.000792] range 0.000417 relative 111.2% |
| 10000\|ycsb-c\|lokijs | readP99Ms | 0.000708 [0.000542..0.001333] range 0.000791 relative 111.7% |
| 10000\|ycsb-c\|lokijs | updateThroughput | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|lokijs | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|lokijs | updateP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|native | throughput | 61614800.697 [22714543.119..63559322.034] range 40844778.915 relative 66.29% |
| 10000\|ycsb-c\|native | p50Ms | 0.0000410 [0.0000410..0.0000420] range 0.00000100 relative 2.439% |
| 10000\|ycsb-c\|native | p99Ms | 0.0000840 [0.0000830..0.000375] range 0.000292 relative 347.6% |
| 10000\|ycsb-c\|native | readThroughput | 61614800.697 [22714543.119..63559322.034] range 40844778.915 relative 66.29% |
| 10000\|ycsb-c\|native | readP50Ms | 0.0000410 [0.0000410..0.0000420] range 0.00000100 relative 2.439% |
| 10000\|ycsb-c\|native | readP99Ms | 0.0000840 [0.0000830..0.000375] range 0.000292 relative 347.6% |
| 10000\|ycsb-c\|native | updateThroughput | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|native | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|native | updateP99Ms | 0 [0..0] range 0 relative 0% |

### Cold start

| case | metric | median [min..max] range relative |
| --- | --- | --- |
| 100000\|bananadb | meanMs | 0.002138 [0.001988..0.002471] range 0.000483 relative 22.61% |
| 100000\|bananadb | p50Ms | 0.001125 [0.001042..0.001167] range 0.000125 relative 11.11% |
| 100000\|bananadb | p99Ms | 0.02000 [0.01717..0.02579] range 0.008625 relative 43.13% |
| 100000\|bananadb | minMs | 0.001083 [0.00100..0.001125] range 0.000125 relative 11.54% |
| 100000\|bananadb | maxMs | 0.02000 [0.01717..0.02579] range 0.008625 relative 43.13% |
| 100000\|lokijs | meanMs | 0.01171 [0.01074..0.01314] range 0.002394 relative 20.44% |
| 100000\|lokijs | p50Ms | 0.006416 [0.005750..0.007042] range 0.001292 relative 20.14% |
| 100000\|lokijs | p99Ms | 0.08321 [0.07475..0.09775] range 0.02300 relative 27.64% |
| 100000\|lokijs | minMs | 0.006041 [0.005458..0.006750] range 0.001292 relative 21.39% |
| 100000\|lokijs | maxMs | 0.08321 [0.07475..0.09775] range 0.02300 relative 27.64% |
| 100000\|native | meanMs | 0.000806 [0.000485..0.000877] range 0.000392 relative 48.58% |
| 100000\|native | p50Ms | 0.0000830 [0.0000830..0.0000840] range 0.00000100 relative 1.205% |
| 100000\|native | p99Ms | 0.01413 [0.008083..0.01533] range 0.007250 relative 51.33% |
| 100000\|native | minMs | 0.0000830 [0.0000410..0.0000830] range 0.0000420 relative 50.60% |
| 100000\|native | maxMs | 0.01413 [0.008083..0.01533] range 0.007250 relative 51.33% |
| 10000\|bananadb | meanMs | 0.002387 [0.002248..0.003052] range 0.000804 relative 33.67% |
| 10000\|bananadb | p50Ms | 0.001209 [0.001167..0.001583] range 0.000416 relative 34.41% |
| 10000\|bananadb | p99Ms | 0.02063 [0.01846..0.02508] range 0.006625 relative 32.12% |
| 10000\|bananadb | minMs | 0.001083 [0.001042..0.001458] range 0.000416 relative 38.41% |
| 10000\|bananadb | maxMs | 0.02063 [0.01846..0.02508] range 0.006625 relative 32.12% |
| 10000\|lokijs | meanMs | 0.01228 [0.01141..0.01953] range 0.008127 relative 66.16% |
| 10000\|lokijs | p50Ms | 0.006708 [0.006417..0.007958] range 0.001541 relative 22.97% |
| 10000\|lokijs | p99Ms | 0.08817 [0.07029..0.1625] range 0.09221 relative 104.6% |
| 10000\|lokijs | minMs | 0.006083 [0.005834..0.007375] range 0.001541 relative 25.33% |
| 10000\|lokijs | maxMs | 0.08817 [0.07029..0.1625] range 0.09221 relative 104.6% |
| 10000\|native | meanMs | 0.000438 [0.000386..0.000459] range 0.0000729 relative 16.66% |
| 10000\|native | p50Ms | 0.000167 [0.000167..0.000208] range 0.0000410 relative 24.55% |
| 10000\|native | p99Ms | 0.005291 [0.004458..0.005917] range 0.001459 relative 27.58% |
| 10000\|native | minMs | 0.000125 [0.000125..0.000166] range 0.0000410 relative 32.80% |
| 10000\|native | maxMs | 0.005291 [0.004458..0.005917] range 0.001459 relative 27.58% |

### Bulk load

| case | metric | median [min..max] range relative |
| --- | --- | --- |
| 100000\|bananadb | throughput | 1998476.162 [1778100.460..2014188.305] range 236087.845 relative 11.81% |
| 100000\|bananadb | p50Ms | 0.000375 [0.000375..0.000375] range 3.64e-12 relative 9.701e-7% |
| 100000\|bananadb | p99Ms | 0.000750 [0.000709..0.000833] range 0.000124 relative 16.53% |
| 100000\|lokijs | throughput | 466478.559 [422410.124..489272.696] range 66862.572 relative 14.33% |
| 100000\|lokijs | p50Ms | 0.002000 [0.001958..0.002250] range 0.000292 relative 14.60% |
| 100000\|lokijs | p99Ms | 0.002791 [0.002583..0.003500] range 0.000917 relative 32.86% |
| 100000\|native | throughput | 28653631.748 [28015457.809..31683168.317] range 3667710.508 relative 12.80% |
| 100000\|native | p50Ms | 0.0000420 [0.0000410..0.0000420] range 0.00000100 relative 2.381% |
| 100000\|native | p99Ms | 0.000125 [0.0000840..0.000166] range 0.0000820 relative 65.60% |
| 10000\|bananadb | throughput | 2064392.106 [1708549.771..2253330.704] range 544780.933 relative 26.39% |
| 10000\|bananadb | p50Ms | 0.000375 [0.000334..0.000458] range 0.000124 relative 33.07% |
| 10000\|bananadb | p99Ms | 0.000708 [0.000708..0.000958] range 0.000250 relative 35.31% |
| 10000\|lokijs | throughput | 538865.688 [358908.018..566932.248] range 208024.230 relative 38.60% |
| 10000\|lokijs | p50Ms | 0.001708 [0.001667..0.002459] range 0.000792 relative 46.37% |
| 10000\|lokijs | p99Ms | 0.002333 [0.002209..0.005875] range 0.003666 relative 157.1% |
| 10000\|native | throughput | 23689665.383 [19559902.200..24607812.981] range 5047910.780 relative 21.31% |
| 10000\|native | p50Ms | 0.0000420 [0.0000420..0.0000420] range 0 relative 0% |
| 10000\|native | p99Ms | 0.0000840 [0.0000840..0.0000840] range 0 relative 0% |

### Serial insert

| case | metric | median [min..max] range relative |
| --- | --- | --- |
| 100000\|bananadb | throughput | 1494084.360 [1371181.696..1599029.964] range 227848.268 relative 15.25% |
| 100000\|bananadb | p50Ms | 0.000459 [0.000375..0.000500] range 0.000125 relative 27.23% |
| 100000\|bananadb | p99Ms | 0.000916 [0.000708..0.001000] range 0.000292 relative 31.88% |
| 100000\|lokijs | throughput | 415961.482 [396355.181..427687.414] range 31332.233 relative 7.532% |
| 100000\|lokijs | p50Ms | 0.002292 [0.002208..0.002375] range 0.000167 relative 7.286% |
| 100000\|lokijs | p99Ms | 0.003125 [0.002834..0.003417] range 0.000583 relative 18.66% |
| 100000\|native | throughput | 8801364.211 [8074012.861..9277694.382] range 1203681.521 relative 13.68% |
| 100000\|native | p50Ms | 0.0000420 [0.0000420..0.0000420] range 0 relative 0% |
| 100000\|native | p99Ms | 0.000167 [0.000125..0.000167] range 0.0000420 relative 25.15% |
| 10000\|bananadb | throughput | 2080750.385 [1273141.981..2161821.412] range 888679.431 relative 42.71% |
| 10000\|bananadb | p50Ms | 0.000375 [0.000375..0.000583] range 0.000208 relative 55.47% |
| 10000\|bananadb | p99Ms | 0.000791 [0.000625..0.001166] range 0.000541 relative 68.39% |
| 10000\|lokijs | throughput | 500189.134 [387719.001..520067.006] range 132348.006 relative 26.46% |
| 10000\|lokijs | p50Ms | 0.001833 [0.001792..0.002458] range 0.000666 relative 36.33% |
| 10000\|lokijs | p99Ms | 0.002459 [0.002292..0.004375] range 0.002083 relative 84.71% |
| 10000\|native | throughput | 32410550.931 [11237798.560..38787878.788] range 27550080.228 relative 85.00% |
| 10000\|native | p50Ms | 0.0000420 [0.0000420..0.0000830] range 0.0000410 relative 97.62% |
| 10000\|native | p99Ms | 0.0000840 [0.0000840..0.000208] range 0.000124 relative 147.6% |

### Order backfill

| case | metric | median [min..max] range relative |
| --- | --- | --- |
| 100000\|bananadb | elapsedMs | 317.502 [304.922..340.370] range 35.448 relative 11.16% |
| 100000\|bananadb | p50RoundMs | 62.107 [59.157..66.951] range 7.794 relative 12.55% |
| 100000\|bananadb | p99RoundMs | 66.202 [62.688..76.330] range 13.641 relative 20.61% |
| 100000\|lokijs | elapsedMs | 259.849 [259.315..266.397] range 7.082 relative 2.725% |
| 100000\|lokijs | p50RoundMs | 49.357 [49.204..49.872] range 0.6673 relative 1.352% |
| 100000\|lokijs | p99RoundMs | 63.669 [62.363..65.993] range 3.630 relative 5.702% |
| 100000\|native | elapsedMs | 60.994 [59.427..69.539] range 10.112 relative 16.58% |
| 100000\|native | p50RoundMs | 12.254 [11.797..13.675] range 1.878 relative 15.33% |
| 100000\|native | p99RoundMs | 12.681 [12.029..15.243] range 3.213 relative 25.34% |
| 10000\|bananadb | elapsedMs | 22.057 [17.761..52.351] range 34.590 relative 156.8% |
| 10000\|bananadb | p50RoundMs | 4.265 [3.485..10.282] range 6.797 relative 159.4% |
| 10000\|bananadb | p99RoundMs | 5.390 [3.717..12.672] range 8.956 relative 166.2% |
| 10000\|lokijs | elapsedMs | 24.210 [22.726..32.457] range 9.731 relative 40.19% |
| 10000\|lokijs | p50RoundMs | 4.570 [4.118..5.872] range 1.754 relative 38.37% |
| 10000\|lokijs | p99RoundMs | 6.828 [5.459..8.390] range 2.931 relative 42.93% |
| 10000\|native | elapsedMs | 4.725 [4.526..6.206] range 1.680 relative 35.56% |
| 10000\|native | p50RoundMs | 0.9318 [0.9024..1.204] range 0.3020 relative 32.41% |
| 10000\|native | p99RoundMs | 0.9910 [0.9271..1.316] range 0.3888 relative 39.23% |

### Retained memory (bananaDB, bytes)

| case | metric | median [min..max] range relative |
| --- | --- | --- |
| 10000 | retainedBytes | 7554960.000 [7546656.000..7569320.000] range 22664.000 relative 0.3000% |
| 10000 | loadedBytes | 278842208.000 [278834024.000..278875792.000] range 41768.000 relative 0.01498% |
| 10000 | baselineBytes | 271295552.000 [271279064.000..271306472.000] range 27408.000 relative 0.01010% |
| 100000 | retainedBytes | 74087936.000 [74086792.000..74090096.000] range 3304.000 relative 0.004460% |
| 100000 | loadedBytes | 345353936.000 [345343792.000..345388992.000] range 45200.000 relative 0.01309% |
| 100000 | baselineBytes | 271264792.000 [271255904.000..271298896.000] range 42992.000 relative 0.01585% |


## browser (5 rounds)

browser: chrome 158.0.8127.89
core gzip: 2939 B of 10240 B (within budget)
timer-pair overhead ms: 0 [0..0] range 0 relative 0%
clock resolution ms: 0.1000 [0.1000..0.1000] range 0 relative 0%

### Point workloads (scale|workload|implementation)

| case | metric | median [min..max] range relative |
| --- | --- | --- |
| 100000\|ycsb-a\|bananadb | throughput | 1290322.581 [1265822.782..1345291.468] range 79468.686 relative 6.159% |
| 100000\|ycsb-a\|bananadb | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-a\|bananadb | p99Ms | 0.1000 [0.1000..0.1000] range 0 relative 0% |
| 100000\|ycsb-a\|bananadb | readThroughput | 645161.290 [632911.391..672645.734] range 39734.343 relative 6.159% |
| 100000\|ycsb-a\|bananadb | readP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-a\|bananadb | readP99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-a\|bananadb | updateThroughput | 645161.290 [632911.391..672645.734] range 39734.343 relative 6.159% |
| 100000\|ycsb-a\|bananadb | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-a\|bananadb | updateP99Ms | 0.1000 [0.1000..0.1000] range 0 relative 0% |
| 100000\|ycsb-a\|lokijs | throughput | 41782.730 [40466.716..43664.944] range 3198.228 relative 7.654% |
| 100000\|ycsb-a\|lokijs | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-a\|lokijs | p99Ms | 0.1000 [0.1000..0.2000] range 0.1000 relative 100.0% |
| 100000\|ycsb-a\|lokijs | readThroughput | 20891.365 [20233.358..21832.472] range 1599.114 relative 7.654% |
| 100000\|ycsb-a\|lokijs | readP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-a\|lokijs | readP99Ms | 0 [0..0.1000] range 0.1000 relative n/a |
| 100000\|ycsb-a\|lokijs | updateThroughput | 20891.365 [20233.358..21832.472] range 1599.114 relative 7.654% |
| 100000\|ycsb-a\|lokijs | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-a\|lokijs | updateP99Ms | 0.2000 [0.2000..0.2000] range 0 relative 0% |
| 100000\|ycsb-a\|native | throughput | 26086959.767 [26086954.358..28571429.869] range 2484475.511 relative 9.524% |
| 100000\|ycsb-a\|native | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-a\|native | p99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-a\|native | readThroughput | 13043479.883 [13043477.179..14285714.934] range 1242237.755 relative 9.524% |
| 100000\|ycsb-a\|native | readP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-a\|native | readP99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-a\|native | updateThroughput | 13043479.883 [13043477.179..14285714.934] range 1242237.755 relative 9.524% |
| 100000\|ycsb-a\|native | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-a\|native | updateP99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-b\|bananadb | throughput | 1652892.553 [1474201.464..1744186.042] range 269984.578 relative 16.33% |
| 100000\|ycsb-b\|bananadb | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-b\|bananadb | p99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-b\|bananadb | readThroughput | 1574214.868 [1404029.474..1661162.786] range 257133.312 relative 16.33% |
| 100000\|ycsb-b\|bananadb | readP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-b\|bananadb | readP99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-b\|bananadb | updateThroughput | 78677.686 [70171.990..83023.256] range 12851.266 relative 16.33% |
| 100000\|ycsb-b\|bananadb | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-b\|bananadb | updateP99Ms | 0.1000 [0.1000..0.1000] range 0 relative 0% |
| 100000\|ycsb-b\|lokijs | throughput | 336700.336 [318302.387..350058.343] range 31755.956 relative 9.432% |
| 100000\|ycsb-b\|lokijs | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-b\|lokijs | p99Ms | 0.1000 [0.1000..0.1000] range 0 relative 0% |
| 100000\|ycsb-b\|lokijs | readThroughput | 320673.400 [303151.194..333395.566] range 30244.372 relative 9.432% |
| 100000\|ycsb-b\|lokijs | readP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-b\|lokijs | readP99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-b\|lokijs | updateThroughput | 16026.936 [15151.194..16662.777] range 1511.583 relative 9.432% |
| 100000\|ycsb-b\|lokijs | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-b\|lokijs | updateP99Ms | 0.2000 [0.2000..0.2000] range 0 relative 0% |
| 100000\|ycsb-b\|native | throughput | 46153839.382 [40000000.000..50000007.947] range 10000007.947 relative 21.67% |
| 100000\|ycsb-b\|native | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-b\|native | p99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-b\|native | readThroughput | 43956916.628 [38096000.000..47620007.569] range 9524007.569 relative 21.67% |
| 100000\|ycsb-b\|native | readP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-b\|native | readP99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-b\|native | updateThroughput | 2196922.755 [1904000.000..2380000.378] range 476000.378 relative 21.67% |
| 100000\|ycsb-b\|native | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-b\|native | updateP99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|bananadb | throughput | 1769911.524 [1376146.792..1807228.900] range 431082.108 relative 24.36% |
| 100000\|ycsb-c\|bananadb | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|bananadb | p99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|bananadb | readThroughput | 1769911.524 [1376146.792..1807228.900] range 431082.108 relative 24.36% |
| 100000\|ycsb-c\|bananadb | readP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|bananadb | readP99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|bananadb | updateThroughput | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|bananadb | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|bananadb | updateP99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|lokijs | throughput | 1639344.245 [1518987.342..1801801.817] range 282814.476 relative 17.25% |
| 100000\|ycsb-c\|lokijs | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|lokijs | p99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|lokijs | readThroughput | 1639344.245 [1518987.342..1801801.817] range 282814.476 relative 17.25% |
| 100000\|ycsb-c\|lokijs | readP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|lokijs | readP99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|lokijs | updateThroughput | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|lokijs | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|lokijs | updateP99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|native | throughput | 54545435.630 [42857139.938..60000000.000] range 17142860.062 relative 31.43% |
| 100000\|ycsb-c\|native | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|native | p99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|native | readThroughput | 54545435.630 [42857139.938..60000000.000] range 17142860.062 relative 31.43% |
| 100000\|ycsb-c\|native | readP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|native | readP99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|native | updateThroughput | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|native | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|ycsb-c\|native | updateP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-a\|bananadb | throughput | 1895734.606 [1815431.168..1941747.567] range 126316.399 relative 6.663% |
| 10000\|ycsb-a\|bananadb | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-a\|bananadb | p99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-a\|bananadb | readThroughput | 947867.303 [907715.584..970873.783] range 63158.200 relative 6.663% |
| 10000\|ycsb-a\|bananadb | readP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-a\|bananadb | readP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-a\|bananadb | updateThroughput | 947867.303 [907715.584..970873.783] range 63158.200 relative 6.663% |
| 10000\|ycsb-a\|bananadb | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-a\|bananadb | updateP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-a\|lokijs | throughput | 303030.303 [293111.871..330396.476] range 37284.605 relative 12.30% |
| 10000\|ycsb-a\|lokijs | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-a\|lokijs | p99Ms | 0.1000 [0.1000..0.1000] range 0 relative 0% |
| 10000\|ycsb-a\|lokijs | readThroughput | 151515.152 [146555.935..165198.238] range 18642.302 relative 12.30% |
| 10000\|ycsb-a\|lokijs | readP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-a\|lokijs | readP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-a\|lokijs | updateThroughput | 151515.152 [146555.935..165198.238] range 18642.302 relative 12.30% |
| 10000\|ycsb-a\|lokijs | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-a\|lokijs | updateP99Ms | 0.1000 [0.1000..0.1000] range 0 relative 0% |
| 10000\|ycsb-a\|native | throughput | 46153847.847 [46153839.382..48000000.000] range 1846160.618 relative 4.000% |
| 10000\|ycsb-a\|native | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-a\|native | p99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-a\|native | readThroughput | 23076923.923 [23076919.691..24000000.000] range 923080.309 relative 4.000% |
| 10000\|ycsb-a\|native | readP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-a\|native | readP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-a\|native | updateThroughput | 23076923.923 [23076919.691..24000000.000] range 923080.309 relative 4.000% |
| 10000\|ycsb-a\|native | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-a\|native | updateP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-b\|bananadb | throughput | 2547770.706 [2453987.725..2575107.301] range 121119.576 relative 4.754% |
| 10000\|ycsb-b\|bananadb | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-b\|bananadb | p99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-b\|bananadb | readThroughput | 2420127.393 [2331042.940..2446094.426] range 115051.485 relative 4.754% |
| 10000\|ycsb-b\|bananadb | readP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-b\|bananadb | readP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-b\|bananadb | updateThroughput | 127643.312 [122944.785..129012.876] range 6068.091 relative 4.754% |
| 10000\|ycsb-b\|bananadb | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-b\|bananadb | updateP99Ms | 0.1000 [0..0.1000] range 0.1000 relative 100.0% |
| 10000\|ycsb-b\|lokijs | throughput | 1617250.678 [1589403.974..1655172.414] range 65768.440 relative 4.067% |
| 10000\|ycsb-b\|lokijs | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-b\|lokijs | p99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-b\|lokijs | readThroughput | 1536226.419 [1509774.834..1572248.276] range 62473.441 relative 4.067% |
| 10000\|ycsb-b\|lokijs | readP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-b\|lokijs | readP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-b\|lokijs | updateThroughput | 81024.259 [79629.139..82924.138] range 3294.999 relative 4.067% |
| 10000\|ycsb-b\|lokijs | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-b\|lokijs | updateP99Ms | 0.1000 [0.1000..0.1000] range 4.77e-7 relative 0.0004768% |
| 10000\|ycsb-b\|native | throughput | 63157891.567 [60000000.000..63157907.417] range 3157907.417 relative 5.000% |
| 10000\|ycsb-b\|native | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-b\|native | p99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-b\|native | readThroughput | 59993681.199 [56994000.000..59993696.256] range 2999696.256 relative 5.000% |
| 10000\|ycsb-b\|native | readP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-b\|native | readP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-b\|native | updateThroughput | 3164210.367 [3006000.000..3164211.162] range 158211.162 relative 5.000% |
| 10000\|ycsb-b\|native | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-b\|native | updateP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|bananadb | throughput | 2404809.615 [2177858.443..2414486.908] range 236628.465 relative 9.840% |
| 10000\|ycsb-c\|bananadb | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|bananadb | p99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|bananadb | readThroughput | 2404809.615 [2177858.443..2414486.908] range 236628.465 relative 9.840% |
| 10000\|ycsb-c\|bananadb | readP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|bananadb | readP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|bananadb | updateThroughput | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|bananadb | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|bananadb | updateP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|lokijs | throughput | 2933985.323 [2919708.036..3022670.040] range 102962.004 relative 3.509% |
| 10000\|ycsb-c\|lokijs | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|lokijs | p99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|lokijs | readThroughput | 2933985.323 [2919708.036..3022670.040] range 102962.004 relative 3.509% |
| 10000\|ycsb-c\|lokijs | readP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|lokijs | readP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|lokijs | updateThroughput | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|lokijs | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|lokijs | updateP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|native | throughput | 70588243.214 [70588223.414..75000004.470] range 4411781.056 relative 6.250% |
| 10000\|ycsb-c\|native | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|native | p99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|native | readThroughput | 70588243.214 [70588223.414..75000004.470] range 4411781.056 relative 6.250% |
| 10000\|ycsb-c\|native | readP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|native | readP99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|native | updateThroughput | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|native | updateP50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|ycsb-c\|native | updateP99Ms | 0 [0..0] range 0 relative 0% |

### Cold start

| case | metric | median [min..max] range relative |
| --- | --- | --- |
| 100000\|bananadb | meanMs | 0 [0..0.005000] range 0.005000 relative n/a |
| 100000\|bananadb | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|bananadb | p99Ms | 0 [0..0.1000] range 0.1000 relative n/a |
| 100000\|bananadb | minMs | 0 [0..0] range 0 relative 0% |
| 100000\|bananadb | maxMs | 0 [0..0.1000] range 0.1000 relative n/a |
| 100000\|lokijs | meanMs | 0.005000 [0..0.005000] range 0.005000 relative 100.0% |
| 100000\|lokijs | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|lokijs | p99Ms | 0.1000 [0..0.1000] range 0.1000 relative 100.0% |
| 100000\|lokijs | minMs | 0 [0..0] range 0 relative 0% |
| 100000\|lokijs | maxMs | 0.1000 [0..0.1000] range 0.1000 relative 100.0% |
| 100000\|native | meanMs | 0 [0..0] range 0 relative 0% |
| 100000\|native | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|native | p99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|native | minMs | 0 [0..0] range 0 relative 0% |
| 100000\|native | maxMs | 0 [0..0] range 0 relative 0% |
| 10000\|bananadb | meanMs | 0 [0..0.005000] range 0.005000 relative n/a |
| 10000\|bananadb | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|bananadb | p99Ms | 0 [0..0.1000] range 0.1000 relative n/a |
| 10000\|bananadb | minMs | 0 [0..0] range 0 relative 0% |
| 10000\|bananadb | maxMs | 0 [0..0.1000] range 0.1000 relative n/a |
| 10000\|lokijs | meanMs | 0.005000 [0..0.005000] range 0.005000 relative 100.0% |
| 10000\|lokijs | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|lokijs | p99Ms | 0.1000 [0..0.1000] range 0.1000 relative 100.0% |
| 10000\|lokijs | minMs | 0 [0..0] range 0 relative 0% |
| 10000\|lokijs | maxMs | 0.1000 [0..0.1000] range 0.1000 relative 100.0% |
| 10000\|native | meanMs | 0 [0..0.005000] range 0.005000 relative n/a |
| 10000\|native | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|native | p99Ms | 0 [0..0.1000] range 0.1000 relative n/a |
| 10000\|native | minMs | 0 [0..0] range 0 relative 0% |
| 10000\|native | maxMs | 0 [0..0.1000] range 0.1000 relative n/a |

### Bulk load

| case | metric | median [min..max] range relative |
| --- | --- | --- |
| 100000\|bananadb | throughput | 2544529.250 [2450980.409..2597402.597] range 146422.188 relative 5.754% |
| 100000\|bananadb | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|bananadb | p99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|lokijs | throughput | 609756.098 [580046.405..613873.542] range 33827.137 relative 5.548% |
| 100000\|lokijs | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|lokijs | p99Ms | 0.1000 [0.1000..0.1000] range 0 relative 0% |
| 100000\|native | throughput | 32258065.509 [31250001.863..38461539.872] range 7211538.010 relative 22.36% |
| 100000\|native | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|native | p99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|bananadb | throughput | 3448275.749 [3448275.749..3571428.328] range 123152.579 relative 3.571% |
| 10000\|bananadb | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|bananadb | p99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|lokijs | throughput | 684931.511 [666666.667..694444.440] range 27777.773 relative 4.056% |
| 10000\|lokijs | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|lokijs | p99Ms | 0.1000 [0.1000..0.1000] range 0 relative 0% |
| 10000\|native | throughput | 33333312.141 [33333312.141..33333365.123] range 52.982 relative 0.0001589% |
| 10000\|native | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|native | p99Ms | 0 [0..0] range 0 relative 0% |

### Serial insert

| case | metric | median [min..max] range relative |
| --- | --- | --- |
| 100000\|bananadb | throughput | 2222222.222 [2127659.661..2298850.625] range 171190.964 relative 7.704% |
| 100000\|bananadb | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|bananadb | p99Ms | 0 [0..0] range 0 relative 0% |
| 100000\|lokijs | throughput | 557103.063 [555555.556..566572.235] range 11016.679 relative 1.977% |
| 100000\|lokijs | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|lokijs | p99Ms | 0.1000 [0.1000..0.1000] range 0 relative 0% |
| 100000\|native | throughput | 20000000.000 [11764707.202..24999994.040] range 13235286.837 relative 66.18% |
| 100000\|native | p50Ms | 0 [0..0] range 0 relative 0% |
| 100000\|native | p99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|bananadb | throughput | 2898550.685 [2777777.851..2985074.499] range 207296.648 relative 7.152% |
| 10000\|bananadb | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|bananadb | p99Ms | 0 [0..0] range 0 relative 0% |
| 10000\|lokijs | throughput | 657894.735 [638977.642..660066.013] range 21088.371 relative 3.205% |
| 10000\|lokijs | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|lokijs | p99Ms | 0.1000 [0.1000..0.1000] range 0 relative 0% |
| 10000\|native | throughput | 40000000.000 [33333338.632..40000000.000] range 6666661.368 relative 16.67% |
| 10000\|native | p50Ms | 0 [0..0] range 0 relative 0% |
| 10000\|native | p99Ms | 0 [0..0] range 0 relative 0% |

### Order backfill

| case | metric | median [min..max] range relative |
| --- | --- | --- |
| 100000\|bananadb | elapsedMs | 150.900 [147.200..156.500] range 9.300 relative 6.163% |
| 100000\|bananadb | p50RoundMs | 30.200 [29.300..31.300] range 2.000 relative 6.623% |
| 100000\|bananadb | p99RoundMs | 31.600 [30.500..33.500] range 3.000 relative 9.494% |
| 100000\|lokijs | elapsedMs | 224.500 [214.600..226.300] range 11.700 relative 5.212% |
| 100000\|lokijs | p50RoundMs | 42.400 [40.800..43.500] range 2.700 relative 6.368% |
| 100000\|lokijs | p99RoundMs | 53.200 [51.800..53.800] range 2.000 relative 3.759% |
| 100000\|native | elapsedMs | 60.000 [59.200..60.900] range 1.700 relative 2.833% |
| 100000\|native | p50RoundMs | 11.900 [11.800..12.200] range 0.4000 relative 3.361% |
| 100000\|native | p99RoundMs | 12.300 [12.000..12.600] range 0.6000 relative 4.878% |
| 10000\|bananadb | elapsedMs | 11.100 [10.900..12.400] range 1.500 relative 13.51% |
| 10000\|bananadb | p50RoundMs | 2.200 [2.100..2.500] range 0.4000 relative 18.18% |
| 10000\|bananadb | p99RoundMs | 2.300 [2.200..2.700] range 0.5000 relative 21.74% |
| 10000\|lokijs | elapsedMs | 19.100 [18.700..20.000] range 1.300 relative 6.806% |
| 10000\|lokijs | p50RoundMs | 3.700 [3.600..4.000] range 0.4000 relative 10.81% |
| 10000\|lokijs | p99RoundMs | 4.400 [4.300..4.700] range 0.4000 relative 9.091% |
| 10000\|native | elapsedMs | 4.600 [4.600..4.700] range 0.1000 relative 2.174% |
| 10000\|native | p50RoundMs | 0.9000 [0.9000..1.000] range 0.1000 relative 11.11% |
| 10000\|native | p99RoundMs | 1.000 [1.000..1.000] range 0 relative 0% |

### Retained memory (bananaDB, bytes)

| case | metric | median [min..max] range relative |
| --- | --- | --- |
| 10000 | retainedBytes | 4628076.000 [4628076.000..4628508.000] range 432.000 relative 0.009334% |
| 10000 | loadedBytes | 188912936.000 [188895328.000..188920596.000] range 25268.000 relative 0.01338% |
| 10000 | baselineBytes | 184284860.000 [184267228.000..184292088.000] range 24860.000 relative 0.01349% |
| 100000 | retainedBytes | 45648156.000 [45647508.000..45649128.000] range 1620.000 relative 0.003549% |
| 100000 | loadedBytes | 229938604.000 [229922616.000..229946912.000] range 24296.000 relative 0.01057% |
| 100000 | baselineBytes | 184291096.000 [184273488.000..184298756.000] range 25268.000 relative 0.01371% |
