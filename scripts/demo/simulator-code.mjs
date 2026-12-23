// The code of DEMO-4122 in simulator-common, so that the review screen has something to read: before the ticket, committed on
// its branch, and in the worktree now.
const src = 'core/src/main/java/com/acme/simulator/';

const runner = `package com.acme.simulator;

import com.acme.simulator.http.OrderClient;
import java.util.List;

/** Sends the orders of one scenario to the order service. */
class ScenarioRunner {
  private final OrderClient orders;
  private final ScenarioLog log;

  ScenarioRunner(OrderClient orders, ScenarioLog log) {
    this.orders = orders;
    this.log = log;
  }

  void runAll(List<Scenario> scenarios) {
    for (Scenario scenario : scenarios) {
      log.started(scenario.name());
      run(scenario);
      log.finished(scenario.name());
    }
  }

  private void run(Scenario scenario) {
    switch (scenario.kind()) {
      case SINGLE -> sendOrder(scenario, customerId(1));
      case REPEATED -> sendTwice(scenario, customerId(2));
      case LARGE -> sendOrder(scenario.withLines(500), customerId(3));
      case CANCELLED -> cancel(sendOrder(scenario, customerId(4)));
    }
  }

  private void sendTwice(Scenario scenario, long customer) {
    sendOrder(scenario, customer);
    sendOrder(scenario, customer);
  }

  /** The customers 1 to 4 exist on every test environment. */
  private long customerId(int number) {
    return number;
  }

  private String sendOrder(Scenario scenario, long customer) {
    return orders.create(scenario.toOrder(customer));
  }

  private void cancel(String orderId) {
    orders.cancel(orderId);
  }
}
`;
const factory = `package com.acme.simulator;

import com.acme.simulator.http.CustomerClient;

/** Creates one customer per scenario, so that erasing a customer never touches the orders of another one. */
public class CustomerFactory {
  private final CustomerClient customers;

  public CustomerFactory(CustomerClient customers) {
    this.customers = customers;
  }

  public long create(String scenario) {
    return customers.create("Simulator " + scenario, "simulator@example.com");
  }
}
`;
const factoryTest = `class CustomerFactoryTest {
  private final FakeCustomerClient client = new FakeCustomerClient();

  @Test
  void createsAnotherCustomerForEveryScenario() {
    var customers = new CustomerFactory(client);
    assertThat(customers.create("single")).isNotEqualTo(customers.create("repeated"));
  }
}
`;
const log = width => ['class ScenarioLog {', ' void started(String name) {', '  System.out.println("started " + name);', ' }', '', ' void finished(String name) {', '  System.out.println("finished " + name);', ' }', '}', '']
  .map(line => line.replace(/^ +/, spaces => ' '.repeat(spaces.length * width))).join('\n');
const config = timeout => `simulator:\n  orders-url: http://localhost:8080\n  timeout: ${timeout}\n`;

export const before = { [`${src}ScenarioRunner.java`]: runner, [`${src}ScenarioLog.java`]: log(4), 'core/src/main/resources/application.yml': config('2s') };
export const committed = { [`${src}CustomerFactory.java`]: factory, 'core/src/test/java/com/acme/simulator/CustomerFactoryTest.java': factoryTest };
export const uncommitted = {
  [`${src}ScenarioRunner.java`]: runner
    .replace('  private final ScenarioLog log;\n', '  private final ScenarioLog log;\n  private final CustomerFactory customers;\n')
    .replace('ScenarioRunner(OrderClient orders, ScenarioLog log) {', 'ScenarioRunner(OrderClient orders, ScenarioLog log, CustomerFactory customers) {')
    .replace('    this.log = log;\n', '    this.log = log;\n    this.customers = customers;\n')
    .replace(/customerId\([1-4]\)/g, 'customers.create(scenario.name())')
    .replace(/ {2}\/\*\* The customers 1 to 4[^}]*}\n\n/, ''),
  [`${src}ScenarioLog.java`]: log(2),
  [`${src}http/CustomerClient.java`]: `package com.acme.simulator.http;

/** Calls customer-service on the test environment. */
public interface CustomerClient {
  long create(String name, String email);
}
`,
  'core/src/main/resources/application.yml': config('10s'),
};
